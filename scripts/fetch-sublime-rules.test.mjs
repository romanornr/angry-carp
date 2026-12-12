import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitBlobHash, pinnedSublimeRules } from '../core/src/node/rule-pack/description.ts';
import { materialize } from './fetch-sublime-rules.mjs';

test('a correct local copy cannot hide a different upstream revision or a wrong digest', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sublime-fixtures-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pin = pinnedSublimeRules().commit;
  const previous = 'a'.repeat(40);
  const original = Buffer.from('original');
  const licence = Buffer.from('licence');
  const entry = { file: 'a.yml', path: 'detection-rules/a.yml', commit: previous, blob: await gitBlobHash(original), sha256: hash('sha256', original) };

  for (const [commit, content] of [[previous, original], [pin, Buffer.from('changed')]]) {
    const directory = join(root, 'sublime-rules', commit);
    await mkdir(join(directory, 'detection-rules'), { recursive: true });
    await writeFile(join(directory, 'LICENSE'), licence);
    await writeFile(join(directory, entry.path), content);
    const files = { LICENSE: await gitBlobHash(licence), [entry.path]: await gitBlobHash(content) };
    await writeFile(join(directory, 'verified.json'), JSON.stringify({ commit, verifiedAt: new Date().toISOString(), files }));
  }

  const folders = ['fields/rules', 'upstream', 'wordpress', 'candidates'];

  for (const folder of folders) {
    await mkdir(join(root, folder), { recursive: true });
    await writeFile(join(root, folder, 'rules.json'), JSON.stringify([entry]));
  }

  const options = { testdata: root, cacheRoot: root, signal: t.signal };
  assert.equal(await materialize(options), undefined);

  for (const folder of folders) assert.deepEqual(await readFile(join(root, folder, entry.file)), original);

  for (const change of [{ commit: pin }, { sha256: '0'.repeat(64) }, { blob: '0'.repeat(40) }]) {
    await writeFile(join(root, 'upstream', 'rules.json'), JSON.stringify([{ ...entry, ...change }]));
    await assert.rejects(materialize(options), { reason: 'verification_failed' });
    assert.deepEqual(await readFile(join(root, 'upstream', entry.file)), original);
  }
});
