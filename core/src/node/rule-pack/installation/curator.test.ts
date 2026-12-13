import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Curator, gitBlobHash } from './curator.ts';

const commit = 'b'.repeat(40);
const yaml = 'name: test rule\ndetection: true\n';
const marker = { commit, verifiedAt: '2026-10-09T00:00:00.000Z', files: { LICENSE: 'fd4ccf48a4a0811fa4a7709f1e8d484fa29c987b', 'detection-rules/test.yml': '6057ed7616714309c6e3af703bd616bf0b08c034' } };
const options = { commit, allowNetwork: false, signal: new AbortController().signal };

async function seed(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'rule cache '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'sublime-rules', commit);
  await mkdir(join(directory, 'detection-rules'), { recursive: true });
  await writeFile(join(directory, 'detection-rules/test.yml'), yaml);
  await writeFile(join(directory, 'LICENSE'), 'Synthetic test licence\n');
  await writeFile(join(directory, 'verified.json'), JSON.stringify(marker));

  return { directory, root, curator: new Curator({ cacheRoot: root }) };
}

async function cacheContents(root: string) {
  const contents = new Map<string, Buffer | string | null>();

  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile()) contents.set(path, await readFile(path));
    else if (entry.isSymbolicLink()) contents.set(path, await readlink(path));
    else contents.set(path, null);
  }

  return contents;
}

test('invalid commits and pre-aborted requests cannot use a valid pack', async t => {
  const { root, curator, directory } = await seed(t);
  assert.deepEqual(await curator.import(options), { kind: 'ready', directory, commit, fetched: false });
  assert.deepEqual(await curator.import({ ...options, signal: AbortSignal.abort() }), { kind: 'unavailable', reason: 'cancelled' });
  assert.deepEqual(await curator.import({ ...options, signal: AbortSignal.abort(new DOMException('deadline', 'TimeoutError')) }), { kind: 'unavailable', reason: 'timeout' });

  for (const commit of ['main', 'abc', 'A'.repeat(40), 'g'.repeat(40), '../escape', '']) assert.deepEqual(await curator.import({ ...options, commit, allowNetwork: true }), { kind: 'unavailable', reason: 'verification_failed' });

  assert.deepEqual(await readdir(join(root, 'sublime-rules')), [commit]);
});

test('damaged cache preserved online and offline', async t => {
  const mutations: [string, (directory: string) => Promise<unknown>][] = [
    ['rule changed', directory => writeFile(join(directory, 'detection-rules/test.yml'), 'changed')],
    ['rule missing', directory => rm(join(directory, 'detection-rules/test.yml'))],
    ['licence changed', directory => writeFile(join(directory, 'LICENSE'), 'changed')],
    ['licence missing', directory => rm(join(directory, 'LICENSE'))],
    ['marker malformed', directory => writeFile(join(directory, 'verified.json'), '{')],
    ['wrong commit', directory => writeFile(join(directory, 'verified.json'), JSON.stringify({ ...marker, commit: 'a'.repeat(40) }))],
    ['marker missing', directory => rm(join(directory, 'verified.json'))],
    ['extra file', directory => writeFile(join(directory, 'extra'), 'extra')],
    ['nested directory', directory => mkdir(join(directory, 'detection-rules', 'nested'))],
    ['oversized file with matching digest', async directory => {
      const licence = Buffer.alloc(1024 * 1024 + 1);
      const files = { ...marker.files, LICENSE: await gitBlobHash(licence) };
      await writeFile(join(directory, 'LICENSE'), licence);
      await writeFile(join(directory, 'verified.json'), JSON.stringify({ ...marker, files }));
    }],
    ['oversized marker with valid JSON', directory => writeFile(join(directory, 'verified.json'), JSON.stringify(marker).padEnd(8 * 1024 * 1024 + 1))],
    ['empty target', async directory => { await rm(directory, { recursive: true }); await mkdir(directory); }],
    ['file target', async directory => { await rm(directory, { recursive: true }); await writeFile(directory, 'occupied'); }],
    ['link target', async directory => { await rm(directory, { recursive: true }); await symlink('other', directory); }],
  ];

  for (const name of ['LICENSE', 'verified.json', 'detection-rules']) {
    mutations.push([`linked ${name} with unchanged contents`, async directory => {
      const path = join(directory, name);
      const target = join(directory, '../..', name);
      await rename(path, target);
      await symlink(target, path);
    }]);
  }

  for (const [name, mutate] of mutations) {
    await t.test(name, async t => {
      const { directory, root, curator } = await seed(t);
      await mutate(directory);
      const before = await cacheContents(root);

      for (const allowNetwork of [true, false]) {
        assert.deepEqual(await curator.import({ ...options, allowNetwork }), { kind: 'unavailable', reason: 'cache_invalid', directory });
        assert.deepEqual(await cacheContents(root), before);
      }
    });
  }
});

test('a permission failure is a filesystem error', async t => {
  const { directory, curator } = await seed(t);
  await chmod(join(directory, 'verified.json'), 0);
  assert.deepEqual(await curator.import(options), { kind: 'unavailable', reason: 'filesystem_error' });
});
