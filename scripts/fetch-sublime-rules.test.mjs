import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitBlobHash, pinnedSublimeRules } from '../core/src/node/rule-pack/description.ts';
import { materialize } from './fetch-sublime-rules.mjs';

test('fixture setup verifies the source and preserves local copies', async t => {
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

  const copy = join(root, 'upstream', entry.file);
  const manifest = join(root, 'upstream', 'rules.json');
  await utimes(copy, 1, 1);
  assert.equal(await materialize(options), undefined);
  assert.equal((await stat(copy)).mtimeMs, 1000);

  for (const change of [{ commit: pin }, { sha256: '0'.repeat(64) }, { blob: '0'.repeat(40) }]) {
    await writeFile(manifest, JSON.stringify([{ ...entry, ...change }]));
    await assert.rejects(materialize(options), { reason: 'verification_failed' });
    assert.deepEqual(await readFile(copy), original);
  }

  await writeFile(manifest, JSON.stringify([entry]));
  await writeFile(copy, 'my edits');
  await assert.rejects(materialize(options), { reason: 'verification_failed', path: copy });
  assert.equal(await readFile(copy, 'utf8'), 'my edits');

  for (const createLink of [symlink, link]) {
    await rm(copy);
    await createLink(join(root, 'wordpress', entry.file), copy);
    await assert.rejects(materialize(options), { reason: 'verification_failed', path: copy });
  }
});
