// A commit directory becomes visible only after its files have been verified.
// Rechecking against the local marker detects damage but assumes the marker and files were not forged together.
import fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import envPaths from 'env-paths';
import * as v from 'valibot';
import { download } from './download.ts';
import { commitSchema, gitBlobHash, markerSchema, packLimits, PackError, throwIfAborted, type FileMap, type GitCommit, type RulePack, type RulePackFailure } from './description.ts';
export { pinnedSublimeRules, gitBlobHash, rulePackFailureMessage, type RulePack, type RulePackFailure } from './description.ts';

const maxMarkerBytes = 8 * 1024 * 1024;
type Target = { directory: string; commit: GitCommit; signal: AbortSignal };

export function defaultCacheRoot(): string {
  return process.env.ANGRY_CARP_CACHE_DIR || envPaths('angry-carp', { suffix: '' }).cache;
}

export async function acquireRulePack(options: { cacheRoot: string; commit: string; allowNetwork: boolean; signal: AbortSignal }): Promise<RulePack | RulePackFailure> {
  const { allowNetwork, signal } = options;
  const parsed = v.safeParse(commitSchema, options.commit);
  if (!parsed.success) return { kind: 'unavailable', reason: 'verification_failed' };
  const commit = parsed.output;
  const parent = resolve(options.cacheRoot, 'sublime-rules');
  const target = { directory: join(parent, commit), commit, signal };

  try {
    const current = await readPack(target);
    if (current) return current;
    if (!allowNetwork) return { kind: 'unavailable', reason: 'offline' };

    await fs.mkdir(parent, { recursive: true });
    throwIfAborted(signal);
    const stage = await fs.mkdtemp(join(parent, '.stage-'));

    try {
      return await install(target, stage);
    } finally {
      await fs.rm(stage, { recursive: true, force: true });
    }
  } catch (error) {
    return { kind: 'unavailable', reason: error instanceof PackError ? error.reason : 'filesystem_error' };
  }
}

// Only an absent target permits downloading or publishing.
// An existing directory without a marker is an invalid cache entry and must stay untouched.
async function readPack({ directory, commit, signal }: Target, expectedMarker?: Buffer): Promise<RulePack | RulePackFailure | undefined> {
  throwIfAborted(signal);
  const invalid = { kind: 'unavailable', reason: 'cache_invalid', directory } satisfies RulePackFailure;

  try {
    if (!(await fs.lstat(directory)).isDirectory()) return invalid;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }

  try {
    throwIfAborted(signal);
    const markerPath = join(directory, 'verified.json');
    const stat = await fs.lstat(markerPath);
    if (!stat.isFile() || stat.size > maxMarkerBytes) return invalid;
    const bytes = await fs.readFile(markerPath);
    if (expectedMarker && !bytes.equals(expectedMarker)) return invalid;
    const marker = v.parse(markerSchema, JSON.parse(bytes.toString('utf8')));
    if (marker.commit !== commit || !await verifyFiles({ directory, files: marker.files, signal })) return invalid;
    return { kind: 'ready', directory, commit, fetched: false };
  } catch (error) {
    throwIfAborted(signal);
    if (error instanceof v.ValiError || error instanceof SyntaxError || (error instanceof Error && 'code' in error && error.code === 'ENOENT')) return invalid;
    throw error;
  }
}

async function verifyFiles({ directory, files, signal }: { directory: string; files: FileMap; signal: AbortSignal }): Promise<boolean> {
  throwIfAborted(signal);
  const root = await fs.readdir(directory, { withFileTypes: true });
  if (root.length !== 3 || !root.some(entry => entry.name === 'verified.json' && entry.isFile())) return false;
  if (!root.some(entry => entry.name === 'detection-rules' && entry.isDirectory())) return false;
  if (!root.some(entry => entry.name === 'LICENSE' && entry.isFile())) return false;
  const rules = await fs.readdir(join(directory, 'detection-rules'), { withFileTypes: true });
  if (rules.length + 1 !== Object.keys(files).length) return false;
  if (rules.some(rule => !rule.isFile() || !Object.hasOwn(files, `detection-rules/${rule.name}`))) return false;
  let total = 0;

  for (const [path, oid] of Object.entries(files)) {
    throwIfAborted(signal);
    const filename = join(directory, path);
    const stat = await fs.lstat(filename);
    total += stat.size;
    if (!stat.isFile() || stat.size > packLimits.fileBytes || total > packLimits.totalBytes) return false;
    throwIfAborted(signal);
    if (await gitBlobHash(await fs.readFile(filename)) !== oid) return false;
  }

  throwIfAborted(signal);

  return true;
}

async function install(target: Target, stage: string): Promise<RulePack | RulePackFailure> {
  const { directory, commit, signal } = target;
  const { directory: staged, files } = await download({ stage, commit, signal });
  throwIfAborted(signal);
  const marker = Buffer.from(JSON.stringify({ commit, verifiedAt: new Date().toISOString(), files }) + '\n');
  if (marker.length > maxMarkerBytes) throw new PackError('limit_exceeded');
  await fs.writeFile(join(staged, 'verified.json'), marker, { flag: 'wx' });

  // Before publication the marker must still describe the tree we fetched.
  const verified = await readPack({ directory: staged, commit, signal }, marker);
  if (verified?.kind !== 'ready') throw new PackError('verification_failed');

  // Another process may have published while we were downloading or may win the rename.
  const current = await readPack(target);
  if (current) return current;
  throwIfAborted(signal);

  try {
    await fs.rename(staged, directory);
  } catch (error) {
    const winner = await readPack(target);
    if (winner) return winner;
    throw error;
  }

  return { kind: 'ready', directory, commit, fetched: true };
}
