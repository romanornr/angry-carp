// The pin identifies a commit while each marker and fixture records individual Git blob IDs.
// A verified file can still use syntax the MQL engine does not support.
import { readFileSync } from 'node:fs';
import git from 'isomorphic-git';
import * as v from 'valibot';

export const packLimits = { files: 8192, fileBytes: 1024 * 1024, totalBytes: 64 * 1024 * 1024 };
const objectIdSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{40}$/));
export const commitSchema = v.pipe(objectIdSchema, v.brand('GitCommit'));
const blobSchema = v.pipe(objectIdSchema, v.brand('GitBlob'));
export type GitCommit = v.InferOutput<typeof commitSchema>;
type GitBlob = v.InferOutput<typeof blobSchema>;

const basenameSchema = v.pipe(v.string(), v.regex(/^[^/\\:]+\.yml$/), v.check(value => !value.includes('\0')));
const rulePathSchema = v.pipe(v.string(), v.check(value => value.startsWith('detection-rules/') && v.safeParse(basenameSchema, value.slice('detection-rules/'.length)).success));
export const selectedPathSchema = v.union([v.literal('LICENSE'), rulePathSchema]);
export const fileMapSchema = v.pipe(v.record(selectedPathSchema, blobSchema), v.check(files => {
  const count = Object.keys(files).length;

  return Object.hasOwn(files, 'LICENSE') && count >= 2 && count <= packLimits.files;
}));
export type FileMap = v.InferOutput<typeof fileMapSchema>;
export const markerSchema = v.strictObject({ commit: commitSchema, verifiedAt: v.pipe(v.string(), v.isoTimestamp()), files: fileMapSchema });
const sourceSchema = v.strictObject({ repository: v.literal('sublime-security/sublime-rules'), commit: commitSchema, directory: v.literal('detection-rules'), licence: v.literal('MIT') });
const fixtureSchema = v.pipe(v.strictObject({ file: basenameSchema, path: v.string(), commit: commitSchema, blob: blobSchema, sha256: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)) }),
  v.check(entry => entry.path === 'detection-rules/' + entry.file));
export const fixtureManifestSchema = v.pipe(v.array(fixtureSchema), v.minLength(1), v.check(entries => new Set(entries.map(entry => entry.file)).size === entries.length));

export type RulePack = { kind: 'ready'; directory: string; commit: GitCommit; fetched: boolean };
export type DownloadedPack = { tempDir: string; directory: string; files: FileMap };

export type RulePackFailure =
  | { kind: 'unavailable'; reason: 'cache_invalid'; directory: string }
  | { kind: 'unavailable'; reason: 'offline' | 'cancelled' | 'timeout' | 'download_failed' | 'rate_limited' | 'verification_failed' | 'limit_exceeded' | 'filesystem_error' };

export function pinnedSublimeRules(): v.InferOutput<typeof sourceSchema> {
  return v.parse(sourceSchema, JSON.parse(readFileSync(new URL('../../../reference-data/sublime-rules/source.json', import.meta.url), 'utf8')));
}

export async function gitBlobHash(content: Uint8Array): Promise<GitBlob> {
  return v.parse(blobSchema, (await git.hashBlob({ object: content })).oid);
}

export class PackError extends Error {
  readonly reason: Exclude<RulePackFailure['reason'], 'cache_invalid'>;

  constructor(reason: PackError['reason'], options?: ErrorOptions) {
    super(reason, options);
    this.reason = reason;
  }
}

export function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw new PackError(signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError' ? 'timeout' : 'cancelled');
}

export function rulePackFailureMessage(failure: RulePackFailure): string {
  const prefix = `Sublime rules unavailable (${failure.reason}). `;

  switch (failure.reason) {
    case 'offline': return prefix + 'Run once with network to obtain the pinned rules.';
    case 'cache_invalid': return prefix + `Remove the cache entry ${JSON.stringify(failure.directory)}, then run once with network. Other cached commits can stay.`;
    case 'cancelled': return prefix + 'Acquisition cancelled.';
    case 'timeout': return prefix + 'Acquisition timed out. Retry when ready.';
    case 'download_failed': return prefix + 'Check network access to GitHub, then retry.';
    case 'rate_limited': return prefix + 'GitHub refused the request. Wait before retrying with network.';
    case 'verification_failed': return prefix + 'Rule verification failed. Report the pinned commit and this reason. Do not edit cached rule files.';
    case 'limit_exceeded': return prefix + 'Rule acquisition exceeded a safety limit. Report the pinned commit and this reason.';
    case 'filesystem_error': return prefix + 'Check cache permissions and available disk space, then retry.';
    default: { const exhaustive: never = failure; return exhaustive; }
  }
}
