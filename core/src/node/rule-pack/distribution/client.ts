// Fetch the pinned commit into a private bare repository so no working tree or system Git configuration is needed.
// Transfer limits bound the HTTP bodies, but Git can inflate larger objects before we can check their size.
import fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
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

  /** The caller provides a private, empty staging directory and owns cleanup on every exit. */
  async download({ commit, dest, allowNetwork, signal }: { commit: GitCommit; dest: string; allowNetwork: boolean; signal: AbortSignal }): Promise<DownloadedPack> {
    throwIfAborted(signal);
    if (!allowNetwork) throw new PackError('offline');
    const url = this.url;
    const base = URL.parse(url);
    if (!base || base.username || base.password || base.search || base.hash) throw new PackError('download_failed');
    const directory = join(dest, 'pack');

    // Reuse the verified pack and its index across all reads of this commit.
    const repo = { fs, gitdir: join(dest, 'download.git'), cache: {} };

    try {
      await mkdir(directory);
      await mkdir(join(directory, 'detection-rules'));
      await git.init({ ...repo, bare: true });
      await git.addRemote({ ...repo, remote: 'origin', url });
      throwIfAborted(signal);
      const fetched = await git.fetch({ ...repo, http: gitHttp(url, signal), url, remote: 'origin', ref: commit, depth: 1, singleBranch: true, tags: false });
      throwIfAborted(signal);
      if (fetched.fetchHead !== commit) throw new PackError('verification_failed');
      const files = await selectedFiles(repo, commit);
      let total = 0;

      for (const [path, oid] of Object.entries(files)) {
        throwIfAborted(signal);
        const { blob, oid: actual } = await git.readBlob({ ...repo, oid });
        total += blob.byteLength;
        if (blob.byteLength > packLimits.fileBytes || total > packLimits.totalBytes) throw new PackError('limit_exceeded');
        if (actual !== oid || await gitBlobHash(blob) !== oid) throw new PackError('verification_failed');
        throwIfAborted(signal);
        await writeFile(join(directory, path), blob);
      }

      throwIfAborted(signal);

      return { tempDir: dest, directory, files };
    } catch (error) {
      throwIfAborted(signal);
      if (error instanceof PackError) throw error;
      if (error instanceof Error && 'code' in error && 'syscall' in error) throw new PackError('filesystem_error', { cause: error });
      throw new PackError('verification_failed', { cause: error });
    }
  }
}

type Repository = Pick<Parameters<typeof git.readTree>[0], 'fs' | 'gitdir' | 'cache'>;

async function selectedFiles(repo: Repository, commit: GitCommit) {
  // Git readers can follow a tag or commit to a different object of the requested type.
  async function readTree(oid: string) {
    const result = await git.readTree({ ...repo, oid });
    if (result.oid !== oid) throw new PackError('verification_failed');
    return result.tree;
  }

  const pinned = await git.readObject({ ...repo, oid: commit, format: 'parsed' });
  if (pinned.format !== 'parsed' || pinned.type !== 'commit' || pinned.oid !== commit) throw new PackError('verification_failed');
  const root = await readTree(pinned.object.tree);
  const licences = root.filter(entry => entry.path === 'LICENSE');
  const directories = root.filter(entry => entry.path === 'detection-rules');
  if (licences.length !== 1 || directories.length !== 1) throw new PackError('verification_failed');
  const [rules] = directories;
  if (rules.type !== 'tree' || rules.mode !== '040000') throw new PackError('verification_failed');

  const tree = await readTree(rules.oid);
  const selected = [...licences, ...tree.filter(entry => entry.path.endsWith('.yml')).map(entry => ({ ...entry, path: `detection-rules/${entry.path}` }))];
  if (selected.length > packLimits.files) throw new PackError('limit_exceeded');
  const paths: Record<string, string> = {};

  for (const entry of selected) {
    if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode) || Object.hasOwn(paths, entry.path)) throw new PackError('verification_failed');
    paths[entry.path] = entry.oid;
  }

  return v.parse(fileMapSchema, paths);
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
