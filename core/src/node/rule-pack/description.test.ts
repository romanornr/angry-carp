import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as v from 'valibot';
import { commitSchema, fixtureManifestSchema, gitBlobHash, markerSchema, pinnedSublimeRules, rulePackFailureMessage, selectedPathSchema, type RulePackFailure } from './description.ts';

test('library blob hash and parsed source identity', async () => {
  assert.equal(await gitBlobHash(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
  assert.equal(pinnedSublimeRules().commit, 'ba89962b1ae8395a67d5214d7ae1f04682b12347');
  assert.equal(pinnedSublimeRules().repository, 'sublime-security/sublime-rules');
  assert.equal(pinnedSublimeRules().directory, 'detection-rules');
});

test('commit and selected path boundaries', () => {
  assert.equal(v.parse(commitSchema, 'a'.repeat(40)), 'a'.repeat(40));

  for (const invalid of ['main', 'abc', 'A'.repeat(40), '', '../elsewhere', 'g'.repeat(40)]) assert.equal(v.safeParse(commitSchema, invalid).success, false);

  for (const path of ['LICENSE', 'detection-rules/test.yml']) assert.equal(v.parse(selectedPathSchema, path), path);

  for (const path of ['detection-rules/a/b.yml', 'detection-rules/../b.yml', 'detection-rules/C:x.yml', 'detection-rules/a\\b.yml', 'detection-rules/a\0.yml', 'detection-rules/.yml', '/LICENSE']) assert.equal(v.safeParse(selectedPathSchema, path).success, false);
});

test('fixture uniqueness and exact publication marker shape', () => {
  const entry = { file: 'test.yml', path: 'detection-rules/test.yml', commit: 'a'.repeat(40), blob: 'b'.repeat(40), sha256: 'c'.repeat(64) };
  assert.deepEqual(v.parse(fixtureManifestSchema, [entry]), [entry]);
  assert.equal(v.safeParse(fixtureManifestSchema, [entry, entry]).success, false);
  assert.equal(v.safeParse(fixtureManifestSchema, [{ ...entry, file: '../test.yml' }]).success, false);
  assert.equal(v.safeParse(fixtureManifestSchema, [{ ...entry, path: 'detection-rules/other.yml' }]).success, false);
  assert.equal(v.safeParse(fixtureManifestSchema, [{ ...entry, sha256: entry.blob }]).success, false);
  const marker = { commit: entry.commit, verifiedAt: '2026-10-09T00:00:00.000Z', files: { LICENSE: entry.blob, [entry.path]: entry.blob } };
  assert.deepEqual(v.parse(markerSchema, marker), marker);
  assert.equal(v.safeParse(markerSchema, { ...marker, formatVersion: 1 }).success, false);
  assert.equal(v.safeParse(markerSchema, { commit: entry.commit, verifiedAt: marker.verifiedAt }).success, false);
  assert.equal(v.safeParse(markerSchema, { ...marker, files: { LICENSE: entry.blob } }).success, false);
});

test('reason-specific recovery guidance', () => {
  const cases: [RulePackFailure, string][] = [
    [{ kind: 'unavailable', reason: 'offline' }, 'Run once with network to obtain the pinned rules.'],
    [{ kind: 'unavailable', reason: 'cache_invalid', directory: '/cache with spaces/commit' }, 'Remove the cache entry "/cache with spaces/commit", then run once with network. Other cached commits can stay.'],
    [{ kind: 'unavailable', reason: 'cancelled' }, 'Acquisition cancelled.'],
    [{ kind: 'unavailable', reason: 'timeout' }, 'Acquisition timed out. Retry when ready.'],
    [{ kind: 'unavailable', reason: 'download_failed' }, 'Check network access to GitHub, then retry.'],
    [{ kind: 'unavailable', reason: 'rate_limited' }, 'GitHub refused the request. Wait before retrying with network.'],
    [{ kind: 'unavailable', reason: 'verification_failed' }, 'Rule verification failed. Report the pinned commit and this reason. Do not edit cached rule files.'],
    [{ kind: 'unavailable', reason: 'limit_exceeded' }, 'Rule acquisition exceeded a safety limit. Report the pinned commit and this reason.'],
    [{ kind: 'unavailable', reason: 'filesystem_error' }, 'Check cache permissions and available disk space, then retry.'],
  ];

  for (const [failure, guidance] of cases) assert.equal(rulePackFailureMessage(failure), `Sublime rules unavailable (${failure.reason}). ${guidance}`);
});
