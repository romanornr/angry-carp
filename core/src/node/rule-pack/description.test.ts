import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as v from 'valibot';
import { fixtureManifestSchema, gitBlobHash, markerSchema, rulePackFailureMessage, selectedPathSchema } from './description.ts';

test('Git hashes the blob including its header', async () => {
  assert.equal(await gitBlobHash(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
});

test('selected paths only allow a licence or one top-level rule', () => {
  for (const path of ['LICENSE', 'detection-rules/test.yml']) assert.equal(v.parse(selectedPathSchema, path), path);

  for (const path of ['detection-rules/a/b.yml', 'detection-rules/../b.yml', 'detection-rules/C:x.yml', 'detection-rules/a\\b.yml', 'detection-rules/a\0.yml', 'detection-rules/.yml', '/LICENSE']) assert.equal(v.safeParse(selectedPathSchema, path).success, false);
});

test('fixture uniqueness and exact publication marker shape', () => {
  const entry = { file: 'test.yml', path: 'detection-rules/test.yml', commit: 'a'.repeat(40), blob: 'b'.repeat(40), sha256: 'c'.repeat(64) };
  assert.equal(v.safeParse(fixtureManifestSchema, [entry, entry]).success, false);
  assert.equal(v.safeParse(fixtureManifestSchema, [{ ...entry, file: '../test.yml', path: 'detection-rules/../test.yml' }]).success, false);
  assert.equal(v.safeParse(fixtureManifestSchema, [{ ...entry, path: 'detection-rules/other.yml' }]).success, false);
  assert.equal(v.safeParse(fixtureManifestSchema, [{ ...entry, sha256: entry.blob }]).success, false);
  const marker = { commit: entry.commit, verifiedAt: '2026-10-09T00:00:00.000Z', files: { LICENSE: entry.blob, [entry.path]: entry.blob } };
  assert.equal(v.safeParse(markerSchema, { ...marker, formatVersion: 1 }).success, false);
  assert.equal(v.safeParse(markerSchema, { commit: entry.commit, verifiedAt: marker.verifiedAt }).success, false);
  assert.equal(v.safeParse(markerSchema, { ...marker, files: { LICENSE: entry.blob } }).success, false);
});

test('cache recovery identifies the affected directory and escapes control characters', () => {
  const directory = '/cache with spaces/line\nbreak';
  const message = rulePackFailureMessage({ kind: 'unavailable', reason: 'cache_invalid', directory });
  assert.ok(message.includes(JSON.stringify(directory)));
  assert.doesNotMatch(message, /[\r\n]/);
});
