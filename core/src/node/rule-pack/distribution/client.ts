// Fetch the pinned commit into a private bare repository so no working tree or system Git configuration is needed.
// Transfer limits bound the HTTP bodies, but Git can inflate larger objects before we can check their size.
import fs from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import git, { type HttpClient } from 'isomorphic-git';
import httpWeb from 'isomorphic-git/http/web';
import * as v from 'valibot';
import { fileMapSchema, gitBlobHash, packLimits, PackError, throwIfAborted, type DownloadedPack, type GitCommit } from '../description.ts';

export type Config = { repositoryUrl?: string };

export class Client {
  private readonly url: string;

  constructor({ repositoryUrl = 'https://github.com/sublime-security/sublime-rules.git' }: Config = {}) {
    this.url = repositoryUrl;
  }

  /** The caller owns the temporary directory after a successful download. */
  async download({ commit, dest, allowNetwork, signal }: { commit: GitCommit; dest: string; allowNetwork: boolean; signal: AbortSignal }): Promise<DownloadedPack> {
    throwIfAborted(signal);
    if (!allowNetwork) throw new PackError('offline');
    const url = this.url;
    const base = new URL(url);
    if (base.username || base.password || base.search || base.hash) throw new PackError('download_failed');
    await mkdir(dest, { recursive: true });
    throwIfAborted(signal);
    const tempDir = await mkdtemp(join(dest, '.stage-'));

    try {
      const directory = join(tempDir, 'pack');
      const gitdir = join(tempDir, 'download.git');
      await mkdir(join(directory, 'detection-rules'), { recursive: true });
      await git.init({ fs, gitdir, bare: true });
      await git.addRemote({ fs, gitdir, remote: 'origin', url });
      throwIfAborted(signal);

      // Reuse the verified pack and its index across all reads of this commit.
      const repo = { fs, gitdir, cache: {} };
      const fetched = await git.fetch({ ...repo, http: gitHttp(url, signal), url, remote: 'origin', ref: commit, depth: 1, singleBranch: true, tags: false });
      throwIfAborted(signal);
      if (fetched.fetchHead !== commit) throw new PackError('verification_failed');
      const pinned = await git.readObject({ ...repo, oid: commit, format: 'parsed' });
      if (pinned.format !== 'parsed' || pinned.type !== 'commit' || pinned.oid !== commit) throw new PackError('verification_failed');
      const root = await git.readTree({ ...repo, oid: pinned.object.tree });
      const licences = root.tree.filter(entry => entry.path === 'LICENSE');
      const directories = root.tree.filter(entry => entry.path === 'detection-rules');
      const [rules] = directories;
      if (root.oid !== pinned.object.tree || licences.length !== 1 || directories.length !== 1 || rules.type !== 'tree' || rules.mode !== '040000') throw new PackError('verification_failed');
      const tree = await git.readTree({ ...repo, oid: rules.oid });
      if (tree.oid !== rules.oid) throw new PackError('verification_failed');
      const selected = [...licences, ...tree.tree.filter(entry => entry.path.endsWith('.yml')).map(entry => ({ ...entry, path: `detection-rules/${entry.path}` }))];
      if (selected.length > packLimits.files) throw new PackError('limit_exceeded');
      const paths: Record<string, string> = {};

      for (const entry of selected) {
        if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode) || Object.hasOwn(paths, entry.path)) throw new PackError('verification_failed');
        paths[entry.path] = entry.oid;
      }

      const files = v.parse(fileMapSchema, paths);
      let total = 0;

      for (const [path, oid] of Object.entries(files)) {
        throwIfAborted(signal);
        const { blob } = await git.readBlob({ ...repo, oid });
        total += blob.byteLength;
        if (blob.byteLength > packLimits.fileBytes || total > packLimits.totalBytes) throw new PackError('limit_exceeded');
        if (await gitBlobHash(blob) !== oid) throw new PackError('verification_failed');
        throwIfAborted(signal);
        await writeFile(join(directory, path), blob);
      }

      throwIfAborted(signal);

      return { tempDir, directory, files };
    } catch (error) {
      await rm(tempDir, { recursive: true, force: true });
      throwIfAborted(signal);
      if (error instanceof PackError) throw error;
      if (error instanceof Error && 'code' in error && 'syscall' in error) throw new PackError('filesystem_error', { cause: error });
      throw new PackError('verification_failed', { cause: error });
    }
  }
}

function gitHttp(url: string, signal: AbortSignal): HttpClient {
  const requests = new Set<string>();

  return {
    async request(request) {
      throwIfAborted(signal);
      const method = request.method ?? 'GET';
      const expected = method === 'GET' ? `${url}/info/refs?service=git-upload-pack` : `${url}/git-upload-pack`;
      if (!['GET', 'POST'].includes(method) || request.url !== expected || requests.has(method)) throw new PackError('download_failed');
      requests.add(method);
      const controller = new AbortController();

      try {
        const body = request.body && await boundedBody(request.body, 1024 * 1024, signal);
        const response = await httpWeb.request({ ...request, body, signal: AbortSignal.any([signal, controller.signal]), fetchOptions: { redirect: 'manual', credentials: 'omit' } });
        if (response.statusCode === 403 || response.statusCode === 429) throw new PackError('rate_limited');
        if (response.statusCode !== 200 || !response.body) throw new PackError('download_failed');
        const limit = method === 'GET' ? 8 * 1024 * 1024 : 16 * 1024 * 1024;

        return { ...response, body: await boundedBody(response.body, limit, signal) };
      } catch (error) {
        controller.abort();
        throwIfAborted(signal);
        if (error instanceof PackError) throw error;
        throw new PackError('download_failed', { cause: error });
      }
    },
  };
}

// Read the complete body before Git starts parsing so a partial response cannot bypass the byte limit.
async function boundedBody(body: AsyncIterable<Uint8Array>, limit: number, signal: AbortSignal) {
  const chunks: Uint8Array[] = [];
  let size = 0;

  for await (const chunk of body) {
    throwIfAborted(signal);
    size += chunk.byteLength;
    if (size > limit) throw new PackError('limit_exceeded');
    chunks.push(chunk);
  }

  throwIfAborted(signal);
  if (!size) throw new PackError('download_failed');
  return buffered(chunks);
}

async function* buffered(chunks: Uint8Array[]): AsyncIterableIterator<Uint8Array> {
  yield* chunks;
}
