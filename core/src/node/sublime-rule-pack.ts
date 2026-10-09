/**
 * Acquires pinned Sublime rules into a verified user cache.
 * Verification uses the commit's own git content hashes, because GitHub archive bytes can change while a commit's contents cannot.
 * https://docs.github.com/en/repositories/working-with-files/using-files/downloading-source-code-archives
 * Cached contents are checked before reuse without contacting GitHub.
 */
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import envPaths from 'env-paths';
import { t, x, type ReadEntry } from 'tar';
import * as v from 'valibot';

export type RulePack = { kind: 'ready'; directory: string; commit: string; fetched: boolean };
export type RulePackFailure = { kind: 'unavailable'; reason: 'offline' | 'cancelled' | 'timeout' | 'download_failed' | 'rate_limited' | 'invalid_archive' | 'verification_failed' | 'limit_exceeded' | 'cache_invalid' | 'filesystem_error' };
const hashSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{40}$/));
const rulePathSchema = v.pipe(v.string(), v.regex(/^detection-rules\/[^/\\:]+\.yml$/), v.check((value) => !value.split('/').some((part) => part === '.' || part === '..')));
const selectedPathSchema = v.union([v.literal('LICENSE'), rulePathSchema]);
const markerSchema = v.strictObject({ commit: hashSchema, verifiedAt: v.pipe(v.string(), v.isoTimestamp()), files: v.record(selectedPathSchema, hashSchema) });
const treeSchema = v.object({ truncated: v.literal(false), tree: v.array(v.object({ path: v.string(), type: v.string(), mode: v.string(), sha: hashSchema })) });
const sourceSchema = v.strictObject({ repository: v.literal('sublime-security/sublime-rules'), commit: hashSchema, directory: v.literal('detection-rules'), licence: v.literal('MIT') });

export function pinnedSublimeRules(): { repository: string; commit: string; directory: string } {
  const source = v.parse(sourceSchema, JSON.parse(readFileSync(new URL('../../reference-data/sublime-rules/source.json', import.meta.url), 'utf8')));

  return { repository: source.repository, commit: source.commit, directory: source.directory };
}

export function defaultCacheRoot(): string {
  return process.env.ANGRY_CARP_CACHE_DIR || envPaths('angry-carp', { suffix: '' }).cache;
}

// Git hashes a blob header followed by the original bytes.
// https://git-scm.com/book/en/v2/Git-Internals-Git-Objects
export function gitBlobHash(content: Uint8Array): string {
  return createHash('sha1').update(`blob ${content.byteLength}\0`).update(content).digest('hex');
}

class PackError extends Error {
  readonly reason: RulePackFailure['reason'];
  constructor(reason: RulePackFailure['reason']) {
    super(reason);
    this.reason = reason;
  }
}

function cancelled(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw new PackError(signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError' ? 'timeout' : 'cancelled');
}

async function inventory(directory: string, prefix = ''): Promise<string[]> {
  const files: string[] = [];

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const key = prefix + entry.name;
    if (entry.isSymbolicLink()) throw new PackError('cache_invalid');
    if (entry.isDirectory()) files.push(...await inventory(join(directory, entry.name), key + '/'));
    else if (entry.isFile()) files.push(key);
    else throw new PackError('cache_invalid');
  }

  return files;
}

async function verifyFiles(directory: string, files: Record<string, string>, marker: boolean): Promise<boolean> {
  const actual = await inventory(directory);
  if (marker) actual.splice(actual.indexOf('verified.json'), actual.includes('verified.json') ? 1 : 0);
  const expected = Object.keys(files);
  if (actual.length !== expected.length || actual.some((key) => !Object.hasOwn(files, key))) return false;

  for (const key of expected) {
    if (gitBlobHash(await readFile(join(directory, ...key.split('/')))) !== files[key]) return false;
  }

  return true;
}

async function cacheState(directory: string, commit: string): Promise<'absent' | 'valid' | 'invalid'> {
  try { await lstat(join(directory, 'verified.json')); }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 'absent';
    throw error;
  }

  try {
    if (!(await lstat(directory)).isDirectory() || !(await lstat(join(directory, 'verified.json'))).isFile()) return 'invalid';
    const marker = v.parse(markerSchema, JSON.parse(await readFile(join(directory, 'verified.json'), 'utf8')));
    if (marker.commit !== commit || !Object.hasOwn(marker.files, 'LICENSE') || Object.keys(marker.files).length < 2) return 'invalid';

    return await verifyFiles(directory, marker.files, true) ? 'valid' : 'invalid';
  } catch { return 'invalid'; }
}

async function download(url: string, signal: AbortSignal, cap: number, accept: string): Promise<Buffer> {
  try {
    cancelled(signal);
    const response = await fetch(url, { signal, redirect: 'manual', credentials: 'omit', headers: { Accept: accept } });

    if (response.status !== 200) {
      await response.body?.cancel();
      throw new PackError(response.status === 403 || response.status === 429 ? 'rate_limited' : 'download_failed');
    }
    if (!response.body) throw new PackError('download_failed');
    const chunks: Uint8Array[] = [];
    let size = 0;

    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > cap) throw new PackError('limit_exceeded');
      chunks.push(chunk);
    }

    return Buffer.concat(chunks);
  } catch (error) {
    cancelled(signal);
    if (error instanceof PackError) throw error;
    throw new PackError('download_failed');
  }
}

export async function ensureRulePack(options: { commit: string; cacheRoot: string; allowNetwork: boolean; signal: AbortSignal;
  archiveUrl?: (commit: string) => string; treeUrl?: (commit: string) => string }): Promise<RulePack | RulePackFailure> {
  const { commit, cacheRoot, allowNetwork, signal } = options;
  if (!v.safeParse(hashSchema, commit).success) return { kind: 'unavailable', reason: 'verification_failed' };
  const parent = join(cacheRoot, 'sublime-rules');
  const directory = join(parent, commit);
  let stage: string | undefined;
  let result: RulePack | RulePackFailure;

  // Following Grype, install into the user cache only after validating the download.
  // https://github.com/anchore/grype/blob/5dbdab183e884c6256aa3bfc3381169142d65ec4/grype/db/v6/installation/curator.go
  try {
    cancelled(signal);
    const cached = await cacheState(directory, commit);
    if (cached === 'valid') return { kind: 'ready', directory, commit, fetched: false };
    if (cached === 'invalid') return { kind: 'unavailable', reason: 'cache_invalid' };
    if (!allowNetwork) return { kind: 'unavailable', reason: 'offline' };
    await mkdir(parent, { recursive: true });
    stage = await mkdtemp(join(parent, '.stage-'));
    const pack = join(stage, 'pack');
    await mkdir(pack);
    const treeBytes = await download(options.treeUrl?.(commit) ?? `https://api.github.com/repos/sublime-security/sublime-rules/git/trees/${commit}?recursive=1`, signal, 8 * 1024 * 1024, 'application/vnd.github+json');
    let files: Record<string, string>;

    try {
      const tree = v.parse(treeSchema, JSON.parse(treeBytes.toString('utf8')));
      files = {};

      for (const entry of tree.tree) {
        if (!v.safeParse(selectedPathSchema, entry.path).success) continue;
        if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) throw new PackError('invalid_archive');
        if (Object.hasOwn(files, entry.path)) throw new PackError('invalid_archive');
        files[entry.path] = entry.sha;
      }

      if (!Object.hasOwn(files, 'LICENSE') || Object.keys(files).length < 2) throw new PackError('invalid_archive');
    } catch { throw new PackError('invalid_archive'); }

    const archive = join(stage, 'archive.tar.gz');
    await writeFile(archive, await download(options.archiveUrl?.(commit) ?? `https://codeload.github.com/sublime-security/sublime-rules/tar.gz/${commit}`, signal, 16 * 1024 * 1024, 'application/gzip'));
    let root: string | undefined;
    let extractionFailure: RulePackFailure['reason'] | undefined;
    const seen = new Set<string>();
    let total = 0;

    try {
      // Tar folds metadata before calling the extraction filter.
      // Inspect its raw entry order first, then let extraction fold per-entry headers.
      let sawEntry = false;
      const inspectEntry = (entry: ReadEntry) => {
        if (entry.type === 'GlobalExtendedHeader') {
          if (sawEntry || entry.path !== 'pax_global_header') extractionFailure = 'invalid_archive';
        } else if (!['File', 'OldFile', 'Directory', 'ExtendedHeader', 'OldExtendedHeader'].includes(entry.type)) {
          extractionFailure = 'invalid_archive';
        }
        sawEntry = true;
      };
      const inspection = t({ strict: true, maxMetaEntrySize: -1, onReadEntry: inspectEntry });
      inspection.on('ignoredEntry', inspectEntry);
      await pipeline(createReadStream(archive), inspection);
      if (extractionFailure) throw new PackError(extractionFailure);

      const extraction = x({ cwd: pack, strip: 1, strict: true, preservePaths: false, filter: (path, entry) => {
        if (extractionFailure) return false;
        const parts = path.replace(/\/$/, '').split('/');

        if (path.startsWith('/') || path.includes('\\') || parts.some((part) => !part || part === '.' || part === '..' || part.includes(':')) || (root !== undefined && root !== parts[0])) {
          extractionFailure = 'invalid_archive';
          return false;
        }
        root = parts[0];

        if (!('type' in entry) || !['File', 'OldFile', 'Directory'].includes(entry.type)) {
          extractionFailure = 'invalid_archive';
          return false;
        }
        if (entry.type === 'Directory') return false;
        const key = parts.slice(1).join('/');

        if (!Object.hasOwn(files, key)) {
          if (/^detection-rules\/[^/]+\.yml$/.test(key)) extractionFailure = 'invalid_archive';
          return false;
        }

        if (seen.has(key)) {
          extractionFailure = 'invalid_archive';
          return false;
        }
        seen.add(key);
        total += entry.size;

        if (seen.size > 8192 || entry.size > 1024 * 1024 || total > 64 * 1024 * 1024) {
          extractionFailure = 'limit_exceeded';
          return false;
        }

        return true;
      } });

      await pipeline(createReadStream(archive), extraction);
    } catch (error) {
      if (error instanceof Error && 'syscall' in error) throw error;
      throw new PackError(extractionFailure ?? 'invalid_archive');
    }

    if (extractionFailure) throw new PackError(extractionFailure);
    if (!await verifyFiles(pack, files, false)) throw new PackError('verification_failed');
    cancelled(signal);
    await writeFile(join(pack, 'verified.json'), JSON.stringify({ commit, verifiedAt: new Date().toISOString(), files }) + '\n');
    cancelled(signal);

    try {
      try {
        await lstat(directory);
        throw new PackError('cache_invalid');
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }

      await rename(pack, directory);
      result = { kind: 'ready', directory, commit, fetched: true };
    } catch {
      result = await cacheState(directory, commit) === 'valid' ? { kind: 'ready', directory, commit, fetched: false } : { kind: 'unavailable', reason: 'cache_invalid' };
    }
  } catch (error) {
    result = { kind: 'unavailable', reason: error instanceof PackError ? error.reason : 'filesystem_error' };
  } finally {
    if (stage) {
      try { await rm(stage, { recursive: true, force: true }); }
      catch { result = { kind: 'unavailable', reason: 'filesystem_error' }; }
    }
  }

  return result;
}
