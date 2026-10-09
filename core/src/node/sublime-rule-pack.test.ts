import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { watch } from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Header, Pax, type HeaderData } from 'tar';
import { defaultCacheRoot, ensureRulePack, gitBlobHash, pinnedSublimeRules } from './sublime-rule-pack.ts';

const commit = 'a'.repeat(40);
const rule = 'detection-rules/a.yml';
const content = Buffer.from('name: synthetic\nsource: true\n');
const licence = Buffer.from('synthetic licence');
const baseEntries = [{ path: 'root/', type: 'Directory' }, { path: `root/${rule}`, content }, { path: 'root/LICENSE', content: licence }] satisfies SyntheticEntry[];
type SyntheticEntry = HeaderData & { content?: Buffer };
const globalHeader = { path: 'pax_global_header', type: 'GlobalExtendedHeader', content: Buffer.from(`52 comment=${commit}\n`) } satisfies SyntheticEntry;
const extendedHeader = { path: 'root/pax', type: 'ExtendedHeader', content: Buffer.from('23 path=root/README.txt\n') } satisfies SyntheticEntry;

function archive(entries: SyntheticEntry[]): Buffer {
  const chunks: Buffer[] = [];

  for (const { content: body = Buffer.alloc(0), ...entry } of entries) {
    const header = new Header({ type: 'File', mode: 0o644, size: body.length, ...entry });
    const block = Buffer.alloc(512);
    header.encode(block);
    chunks.push(block, body, Buffer.alloc((512 - body.length % 512) % 512));
  }

  chunks.push(Buffer.alloc(1024));

  return gzipSync(Buffer.concat(chunks));
}

function tree(files: Record<string, string> = { [rule]: gitBlobHash(content), LICENSE: gitBlobHash(licence) }) {
  return { truncated: false, tree: Object.entries(files).map(([path, sha]) => ({ path, sha, type: 'blob', mode: '100644' })) };
}

test('pin and native cache root', () => {
  assert.equal(pinnedSublimeRules().commit, 'ba89962b1ae8395a67d5214d7ae1f04682b12347');
  assert.equal(gitBlobHash(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
  const previous = process.env.ANGRY_CARP_CACHE_DIR;
  process.env.ANGRY_CARP_CACHE_DIR = '/cache with spaces';
  assert.equal(defaultCacheRoot(), '/cache with spaces');
  if (previous === undefined) delete process.env.ANGRY_CARP_CACHE_DIR;
  else process.env.ANGRY_CARP_CACHE_DIR = previous;
});

test('local acquisition and handled failures leave no stages', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rule pack spaces '));
  t.after(() => rm(root, { recursive: true, force: true }));
  let treeBody: unknown = tree();
  let tarBody = archive(baseEntries);
  let status = 200;
  let requests = 0;
  let duringDownload: (() => void) | undefined;
  const server = createServer((request, response) => {
    requests++;
    response.statusCode = status;
    if (status === 302) response.setHeader('Location', '/elsewhere');

    if (request.url === '/tree') response.end(JSON.stringify(treeBody));
    else if (duringDownload) {
      response.write(tarBody.subarray(0, 10));
      duringDownload();
      response.end(tarBody.subarray(10));
    } else response.end(tarBody);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  let sequence = 0;

  async function acquire(cacheRoot: string, controller = new AbortController(), allowNetwork = true, revision = commit) {
    const result = await ensureRulePack({ commit: revision, cacheRoot, signal: controller.signal, allowNetwork, treeUrl: () => `${url}/tree`, archiveUrl: () => `${url}/archive` });
    const directories = await readdir(join(cacheRoot, 'sublime-rules')).catch(() => []);
    assert.ok(directories.every(name => !name.startsWith('.stage-')), directories.join(','));

    return result;
  }

  function fresh() { return join(root, String(sequence++)); }

  await t.test('success, cached with zero requests, pre-aborted warm and cold, offline and malformed commit', async () => {
    const cache = fresh();
    const first = await acquire(cache);
    assert.equal(first.kind, 'ready');
    assert.ok(first.kind === 'ready' && first.fetched);
    requests = 0;
    assert.deepEqual(await acquire(cache), { ...first, fetched: false });
    assert.equal(requests, 0);
    const controller = new AbortController();
    controller.abort();
    assert.deepEqual(await acquire(cache, controller), { kind: 'unavailable', reason: 'cancelled' });
    assert.deepEqual(await acquire(fresh(), controller), { kind: 'unavailable', reason: 'cancelled' });
    assert.deepEqual(await acquire(fresh(), undefined, false), { kind: 'unavailable', reason: 'offline' });
    assert.deepEqual(await acquire(fresh(), controller, true, 'bad'), { kind: 'unavailable', reason: 'verification_failed' });
  });

  const cases: { name: string; entries?: SyntheticEntry[]; tree?: unknown; reason: string; status?: number; bytes?: Buffer }[] = [
    { name: 'blob mismatch', entries: [baseEntries[0], { path: `root/${rule}`, content: Buffer.from('wrong') }, baseEntries[2]], reason: 'verification_failed' },
    { name: 'unexpected rule', entries: [...baseEntries, { path: 'root/detection-rules/unexpected.yml', content }], reason: 'invalid_archive' },
    { name: 'missing file', entries: baseEntries.slice(0, 2), reason: 'verification_failed' },
    { name: 'truncated tree', tree: { ...tree(), truncated: true }, reason: 'invalid_archive' },
    { name: 'only LICENSE', tree: tree({ LICENSE: gitBlobHash(licence) }), reason: 'invalid_archive' },
    { name: 'duplicate selected path in tree', tree: { ...tree(), tree: [...tree().tree, tree().tree[0]] }, reason: 'invalid_archive' },
    { name: 'duplicate selected archive path', entries: [...baseEntries, baseEntries[1]], reason: 'invalid_archive' },
    { name: 'two roots', entries: [...baseEntries, { path: 'other/README', content }], reason: 'invalid_archive' },
    { name: 'traversal', entries: [...baseEntries, { path: 'root/../escape', content }], reason: 'invalid_archive' },
    { name: 'absolute path', entries: [...baseEntries, { path: '/root/escape', content }], reason: 'invalid_archive' },
    { name: 'backslash', entries: [...baseEntries, { path: 'root/back\\slash', content }], reason: 'invalid_archive' },
    { name: 'symlink', entries: [...baseEntries, { path: 'root/link', type: 'SymbolicLink', linkpath: 'LICENSE' }], reason: 'invalid_archive' },
    { name: 'hard link', entries: [...baseEntries, { path: 'root/link', type: 'Link', linkpath: 'root/LICENSE' }], reason: 'invalid_archive' },
    { name: 'device', entries: [...baseEntries, { path: 'root/device', type: 'CharacterDevice' }], reason: 'invalid_archive' },
    { name: 'FIFO', entries: [...baseEntries, { path: 'root/pipe', type: 'FIFO' }], reason: 'invalid_archive' },
    { name: 'unknown filesystem type', entries: [...baseEntries, { path: 'root/sparse', type: 'SparseFile' }], reason: 'invalid_archive' },
    { name: 'second global header', entries: [globalHeader, globalHeader, ...baseEntries], reason: 'invalid_archive' },
    { name: 'global header after directory', entries: [baseEntries[0], globalHeader, ...baseEntries.slice(1)], reason: 'invalid_archive' },
    { name: 'global header after extended header', entries: [extendedHeader, globalHeader, ...baseEntries], reason: 'invalid_archive' },
    { name: 'wrong global header path', entries: [{ ...globalHeader, path: 'root/pax_global_header' }, ...baseEntries], reason: 'invalid_archive' },
    { name: 'oversized single entry', entries: [{ path: `root/${rule}`, content: Buffer.alloc(1024 * 1024 + 1) }, baseEntries[2]], reason: 'limit_exceeded' },
    { name: 'tree download cap', tree: { padding: 'x'.repeat(8 * 1024 * 1024) }, reason: 'limit_exceeded' },
    { name: 'archive download cap', bytes: Buffer.alloc(16 * 1024 * 1024 + 1), reason: 'limit_exceeded' },
    { name: 'parser error', bytes: Buffer.from('not a tar'), reason: 'invalid_archive' },
    { name: 'redirect refused', status: 302, reason: 'download_failed' },
    { name: '403', status: 403, reason: 'rate_limited' },
    { name: '429', status: 429, reason: 'rate_limited' },
  ];

  for (const item of cases) {
    await t.test(item.name, async () => {
      treeBody = item.tree ?? tree();
      tarBody = item.bytes ?? archive(item.entries ?? baseEntries);
      status = item.status ?? 200;
      assert.deepEqual(await acquire(fresh()), { kind: 'unavailable', reason: item.reason });
    });
  }

  status = 200;
  treeBody = tree();
  tarBody = archive([...baseEntries, { path: 'root/README', content }]);
  await t.test('ordinary unselected README ignored', async () => {
    const result = await acquire(fresh());
    assert.equal(result.kind, 'ready');
    if (result.kind === 'ready') assert.deepEqual((await readdir(result.directory)).sort(), ['LICENSE', 'detection-rules', 'verified.json']);
  });

  await t.test('leading pax_global_header succeeds without extraction', async () => {
    tarBody = archive([globalHeader, ...baseEntries]);
    const result = await acquire(fresh());
    assert.ok(result.kind === 'ready' && result.fetched);
    assert.deepEqual((await readdir(result.directory)).sort(), ['LICENSE', 'detection-rules', 'verified.json']);
  });

  await t.test('per-entry extended headers are folded by tar', async () => {
    const encoded = new Pax({ path: `root/${rule}` }).encode();
    assert.ok(encoded);
    const paxHeader = new Header(encoded);
    assert.ok(paxHeader.size !== undefined);
    const header = { path: 'root/pax', type: 'ExtendedHeader', content: encoded.subarray(512, 512 + paxHeader.size) } satisfies SyntheticEntry;
    tarBody = archive([globalHeader, baseEntries[0], header, { path: 'root/placeholder', content }, baseEntries[2]]);
    assert.equal((await acquire(fresh())).kind, 'ready');
  });

  await t.test('oversized total', async () => {
    const body = Buffer.alloc(1024 * 1024);
    const entries = Array.from({ length: 65 }, (_, index) => ({ path: `root/detection-rules/${index}.yml`, content: body }));
    treeBody = tree(Object.fromEntries([...entries.map(entry => [entry.path.slice(5), gitBlobHash(body)]), ['LICENSE', gitBlobHash(licence)]]));
    tarBody = archive([...entries, baseEntries[2]]);
    assert.deepEqual(await acquire(fresh()), { kind: 'unavailable', reason: 'limit_exceeded' });
  });

  treeBody = tree();
  tarBody = archive(baseEntries);
  await t.test('cancelled during download and timeout', async () => {
    const controller = new AbortController();
    duringDownload = () => controller.abort();
    assert.deepEqual(await acquire(fresh(), controller), { kind: 'unavailable', reason: 'cancelled' });
    const timed = new AbortController();
    duringDownload = () => timed.abort(new DOMException('deadline', 'TimeoutError'));
    assert.deepEqual(await acquire(fresh(), timed), { kind: 'unavailable', reason: 'timeout' });
    duringDownload = undefined;
  });

  await t.test('cancelled before publish', async () => {
    const cache = fresh();
    await mkdir(cache, { recursive: true });
    const controller = new AbortController();
    const watcher = watch(cache, { recursive: true }, (_, filename) => {
      if (filename?.endsWith('a.yml')) controller.abort();
    });

    try { assert.deepEqual(await acquire(cache, controller), { kind: 'unavailable', reason: 'cancelled' }); }
    finally { watcher.close(); }
  });

  await t.test('two simultaneous callers both ready with one published pack', async () => {
    const cache = fresh();
    const options = { commit, cacheRoot: cache, allowNetwork: true, signal: new AbortController().signal, treeUrl: () => `${url}/tree`, archiveUrl: () => `${url}/archive` };
    const results = await Promise.all([ensureRulePack(options), ensureRulePack(options)]);
    assert.ok(results.every(result => result.kind === 'ready'));
    assert.equal(results.filter(result => result.kind === 'ready' && result.fetched).length, 1);
    assert.deepEqual(await readdir(join(cache, 'sublime-rules')), [commit]);
  });

  for (const mutation of ['missing', 'changed', 'marker', 'symlink']) {
    await t.test(`invalid existing cache ${mutation} untouched`, async () => {
      const cache = fresh();
      const result = await acquire(cache);
      assert.ok(result.kind === 'ready');
      const path = join(result.directory, 'detection-rules', 'a.yml');
      if (mutation === 'missing') await rm(path);
      if (mutation === 'changed') await writeFile(path, 'changed');
      if (mutation === 'marker') await writeFile(join(result.directory, 'verified.json'), JSON.stringify({ commit }));

      if (mutation === 'symlink') {
        await rm(path);
        await symlink(join(result.directory, 'LICENSE'), path);
      }

      const before = await readFile(join(result.directory, 'verified.json'));
      requests = 0;
      assert.deepEqual(await acquire(cache), { kind: 'unavailable', reason: 'cache_invalid' });
      assert.equal(requests, 0);
      assert.deepEqual(await readFile(join(result.directory, 'verified.json')), before);
    });
  }

  await t.test('filesystem failure', async () => {
    const cache = fresh();
    await writeFile(cache, 'not a directory');
    assert.deepEqual(await acquire(cache), { kind: 'unavailable', reason: 'filesystem_error' });
  });

  await t.test('existing target without marker is never overwritten', async () => {
    const cache = fresh();
    await mkdir(join(cache, 'sublime-rules', commit), { recursive: true });
    assert.deepEqual(await acquire(cache), { kind: 'unavailable', reason: 'cache_invalid' });
    assert.deepEqual(await readdir(join(cache, 'sublime-rules', commit)), []);
  });
});
