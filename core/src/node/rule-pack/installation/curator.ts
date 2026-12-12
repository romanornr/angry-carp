// A commit directory becomes visible only after its files have been verified.
// Rechecking against the local marker detects damage but assumes the marker and files were not forged together.
import { lstat, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import envPaths from 'env-paths';
import * as v from 'valibot';
import { Client } from '../distribution/client.ts';
import { commitSchema, gitBlobHash, markerSchema, packLimits, PackError, throwIfAborted, type DownloadedPack, type FileMap, type GitCommit, type RulePack, type RulePackFailure } from '../description.ts';
export { pinnedSublimeRules, gitBlobHash, rulePackFailureMessage, type RulePack, type RulePackFailure } from '../description.ts';

const maxMarkerBytes = 8 * 1024 * 1024;
type Target = { directory: string; commit: GitCommit; signal: AbortSignal };
export type Config = { cacheRoot: string; client?: Client };

export function defaultCacheRoot(): string {
  return process.env.ANGRY_CARP_CACHE_DIR || envPaths('angry-carp', { suffix: '' }).cache;
}

export class Curator {
  private readonly parent: string;
  private readonly client: Client;

  constructor({ cacheRoot, client = new Client() }: Config) {
    this.parent = resolve(cacheRoot, 'sublime-rules');
    this.client = client;
  }

  async import(options: { commit: string; allowNetwork: boolean; signal: AbortSignal }): Promise<RulePack | RulePackFailure> {
    const parsed = v.safeParse(commitSchema, options.commit);
    if (!parsed.success) return { kind: 'unavailable', reason: 'verification_failed' };
    const commit = parsed.output;
    const { signal, allowNetwork } = options;
    const target = { directory: join(this.parent, commit), commit, signal };

    try {
      const current = await cachedPack(target);
      if (current) return current;
      if (!allowNetwork) return { kind: 'unavailable', reason: 'offline' };
      const downloaded = await this.client.download({ commit, dest: this.parent, allowNetwork, signal });

      try {
        return await activate(downloaded, target);
      } finally {
        await rm(downloaded.tempDir, { recursive: true, force: true });
      }
    } catch (error) {
      return { kind: 'unavailable', reason: error instanceof PackError ? error.reason : 'filesystem_error' };
    }
  }
}

// Only an absent target permits downloading or publishing.
// An existing directory without a marker is an invalid cache entry and must stay untouched.
async function cachedPack({ directory, commit, signal }: Target): Promise<RulePack | RulePackFailure | undefined> {
  throwIfAborted(signal);
  const invalid = { kind: 'unavailable', reason: 'cache_invalid', directory } satisfies RulePackFailure;

  try {
    if (!(await lstat(directory)).isDirectory()) return invalid;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }

  try {
    throwIfAborted(signal);
    const markerPath = join(directory, 'verified.json');
    const stat = await lstat(markerPath);
    if (!stat.isFile() || stat.size > maxMarkerBytes) return invalid;
    const marker = v.parse(markerSchema, JSON.parse(await readFile(markerPath, 'utf8')));
    if (marker.commit !== commit || !await verifyFiles({ directory, files: marker.files, hasMarker: true, signal })) return invalid;
    return { kind: 'ready', directory, commit, fetched: false };
  } catch (error) {
    throwIfAborted(signal);
    if (error instanceof v.ValiError || error instanceof SyntaxError || (error instanceof Error && 'code' in error && error.code === 'ENOENT')) return invalid;
    throw error;
  }
}

async function verifyFiles({ directory, files, hasMarker, signal }: { directory: string; files: FileMap; hasMarker: boolean; signal: AbortSignal }): Promise<boolean> {
  throwIfAborted(signal);
  const root = await readdir(directory, { withFileTypes: true });
  if (root.length !== (hasMarker ? 3 : 2)) return false;
  if (!root.some(entry => entry.name === 'detection-rules' && entry.isDirectory())) return false;
  if (!root.some(entry => entry.name === 'LICENSE' && entry.isFile())) return false;
  if (hasMarker && !root.some(entry => entry.name === 'verified.json' && entry.isFile())) return false;
  const rules = await readdir(join(directory, 'detection-rules'), { withFileTypes: true });
  if (rules.length + 1 !== Object.keys(files).length) return false;
  if (rules.some(rule => !rule.isFile() || !Object.hasOwn(files, `detection-rules/${rule.name}`))) return false;
  let total = 0;

  for (const [path, oid] of Object.entries(files)) {
    throwIfAborted(signal);
    const filename = join(directory, path);
    const stat = await lstat(filename);
    total += stat.size;
    if (!stat.isFile() || stat.size > packLimits.fileBytes || total > packLimits.totalBytes) return false;
    throwIfAborted(signal);
    if (await gitBlobHash(await readFile(filename)) !== oid) return false;
  }

  throwIfAborted(signal);

  return true;
}

async function activate(downloaded: DownloadedPack, target: Target): Promise<RulePack | RulePackFailure> {
  const { directory, commit, signal } = target;
  if (!await verifyFiles({ directory: downloaded.directory, files: downloaded.files, hasMarker: false, signal })) throw new PackError('verification_failed');
  const marker = JSON.stringify({ commit, verifiedAt: new Date().toISOString(), files: downloaded.files }) + '\n';
  if (Buffer.byteLength(marker) > maxMarkerBytes) throw new PackError('limit_exceeded');
  throwIfAborted(signal);
  await writeFile(join(downloaded.directory, 'verified.json'), marker);

  // Another process may have published while we were downloading or may win the rename.
  const current = await cachedPack(target);
  if (current) return current;
  throwIfAborted(signal);

  try {
    await rename(downloaded.directory, directory);
  } catch (error) {
    const winner = await cachedPack(target);
    if (winner) return winner;
    throw error;
  }

  return { kind: 'ready', directory, commit, fetched: true };
}
