import assert from 'node:assert/strict';
import fsp, { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { Curator, defaultCacheRoot } from './curator.ts';

const commit = 'e55306ce48035e4811b61e618b95f2044b65f763';
const yaml = 'name: test rule\ndetection: true\n';
const marker = { commit, verifiedAt: '2026-10-09T00:00:00.000Z', files: { LICENSE: 'fd4ccf48a4a0811fa4a7709f1e8d484fa29c987b', 'detection-rules/test.yml': '6057ed7616714309c6e3af703bd616bf0b08c034' } };
const options = { commit, allowNetwork: false, signal: new AbortController().signal };

async function seed(root: string) {
  const directory = join(root, 'sublime-rules', commit);
  await mkdir(join(directory, 'detection-rules'), { recursive: true });
  await writeFile(join(directory, 'detection-rules/test.yml'), yaml);
  await writeFile(join(directory, 'LICENSE'), 'Synthetic test licence\n');
  await writeFile(join(directory, 'verified.json'), JSON.stringify(marker));

  return directory;
}

test('a configured cache root can contain spaces', t => {
  const previous = process.env.ANGRY_CARP_CACHE_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.ANGRY_CARP_CACHE_DIR;
    else process.env.ANGRY_CARP_CACHE_DIR = previous;
  });
  process.env.ANGRY_CARP_CACHE_DIR = '/cache with spaces';
  assert.equal(defaultCacheRoot(), '/cache with spaces');
});

test('warm original marker, absolute cache path, offline and pre-abort behavior', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rule cache '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const curator = new Curator({ cacheRoot: root });
  assert.deepEqual(await curator.import(options), { kind: 'unavailable', reason: 'offline' });
  const directory = await seed(root);
  assert.deepEqual(await curator.import(options), { kind: 'ready', directory, commit, fetched: false });
  assert.equal(await readFile(join(directory, 'verified.json'), 'utf8'), JSON.stringify(marker));
  assert.deepEqual(await curator.import({ ...options, signal: AbortSignal.abort() }), { kind: 'unavailable', reason: 'cancelled' });
  assert.deepEqual(await curator.import({ ...options, signal: AbortSignal.abort(new DOMException('deadline', 'TimeoutError')) }), { kind: 'unavailable', reason: 'timeout' });

  for (const commit of ['main', 'abc', 'G'.repeat(40), '../escape', '']) assert.deepEqual(await curator.import({ ...options, commit, allowNetwork: true }), { kind: 'unavailable', reason: 'verification_failed' });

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
    ['wrong hash', directory => writeFile(join(directory, 'verified.json'), JSON.stringify({ ...marker, files: { ...marker.files, LICENSE: 'b'.repeat(40) } }))],
    ['dropped entry', directory => writeFile(join(directory, 'verified.json'), JSON.stringify({ ...marker, files: { LICENSE: marker.files.LICENSE } }))],
    ['missing map', directory => writeFile(join(directory, 'verified.json'), JSON.stringify({ commit, verifiedAt: marker.verifiedAt }))],
    ['marker missing', directory => rm(join(directory, 'verified.json'))],
    ['extra file', directory => writeFile(join(directory, 'extra'), 'extra')],
    ['extra directory', directory => mkdir(join(directory, 'extra'))],
    ['nested directory', directory => mkdir(join(directory, 'detection-rules', 'nested'))],
    ['oversized file', directory => writeFile(join(directory, 'LICENSE'), Buffer.alloc(1024 * 1024 + 1))],
    ['oversized marker', directory => writeFile(join(directory, 'verified.json'), Buffer.alloc(8 * 1024 * 1024 + 1))],
    ['selected link', async directory => { await rm(join(directory, 'LICENSE')); await symlink('verified.json', join(directory, 'LICENSE')); }],
    ['marker link', async directory => { await rm(join(directory, 'verified.json')); await symlink('LICENSE', join(directory, 'verified.json')); }],
    ['empty target', async directory => { await rm(directory, { recursive: true }); await mkdir(directory); }],
    ['file target', async directory => { await rm(directory, { recursive: true }); await writeFile(directory, 'occupied'); }],
    ['link target', async directory => { await rm(directory, { recursive: true }); await symlink('other', directory); }],
  ];

  for (const [name, mutate] of mutations) {
    await t.test(name, async t => {
      const root = await mkdtemp(join(tmpdir(), 'rule damage '));
      t.after(() => rm(root, { recursive: true, force: true }));
      const directory = await seed(root);
      await mutate(directory);
      const stat = await lstat(directory);
      const inventory = stat.isDirectory() ? await readdir(directory) : [];
      const before = stat.isFile() ? await readFile(directory) : undefined;
      const curator = new Curator({ cacheRoot: root });

      for (const allowNetwork of [false, true]) {
        assert.deepEqual(await curator.import({ ...options, allowNetwork }), { kind: 'unavailable', reason: 'cache_invalid', directory: resolve(directory) });
        if (stat.isDirectory()) assert.deepEqual(await readdir(directory), inventory);
        if (before) assert.deepEqual(await readFile(directory), before);
      }

      assert.deepEqual(await readdir(join(root, 'sublime-rules')), [commit]);
    });
  }
});

test('read permission failure distinct from readable corruption', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rule permission '));
  const directory = await seed(root);
  const markerPath = join(directory, 'verified.json');
  t.after(async () => { await chmod(markerPath, 0o600); await rm(root, { recursive: true, force: true }); });
  await chmod(markerPath, 0);
  assert.deepEqual(await new Curator({ cacheRoot: root }).import(options), { kind: 'unavailable', reason: 'filesystem_error' });
  await chmod(markerPath, 0o600);
  await writeFile(markerPath, '{');
  assert.deepEqual(await new Curator({ cacheRoot: root }).import(options), { kind: 'unavailable', reason: 'cache_invalid', directory });
});

test('native structured access error preserved', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rule access '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = await seed(root);
  const original = fsp.lstat;
  const mock = t.mock.method(fsp, 'lstat', (...args: Parameters<typeof fsp.lstat>) => {
    if (args[0] === join(directory, 'verified.json')) throw Object.assign(new Error('access'), { code: 'EACCES' });
    return Reflect.apply(original, fsp, args);
  });
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  assert.deepEqual(await new Curator({ cacheRoot: root }).import(options), { kind: 'unavailable', reason: 'filesystem_error' });
});
