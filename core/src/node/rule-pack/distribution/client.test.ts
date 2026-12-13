import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFileSync, fork, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test, type TestContext } from 'node:test';
import git, { type TreeEntry } from 'isomorphic-git';
import * as v from 'valibot';
import { Client } from './client.ts';
import { Curator } from '../installation/curator.ts';
import { commitSchema, gitBlobHash } from '../description.ts';

const yaml = 'name: test rule\ndetection: true\n';
const licence = 'Synthetic test licence\n';
const expectedFiles = { LICENSE: 'fd4ccf48a4a0811fa4a7709f1e8d484fa29c987b', 'detection-rules/test.yml': '6057ed7616714309c6e3af703bd616bf0b08c034' };

before(() => {
  execFileSync('git', ['--version']);
  execFileSync('git-upload-pack', ['-h'], { env: {} });
});

async function fixture(root: string, entries?: TreeEntry[], content = yaml) {
  const gitdir = join(root, 'fixtures', 'rules.git');
  await git.init({ fs, gitdir, bare: true, defaultBranch: 'main' });
  const blob = await git.writeBlob({ fs, gitdir, blob: Buffer.from(content) });
  const license = await git.writeBlob({ fs, gitdir, blob: Buffer.from(licence) });
  const rules = await git.writeTree({ fs, gitdir, tree: entries ?? [{ mode: '100644', path: 'test.yml', oid: blob, type: 'blob' }] });
  const tree = await git.writeTree({ fs, gitdir, tree: [{ mode: '100644', path: 'LICENSE', oid: license, type: 'blob' }, { mode: '040000', path: 'detection-rules', oid: rules, type: 'tree' }] });
  const author = { name: 'Rule test', email: 'test@example.invalid', timestamp: 1700000000, timezoneOffset: 0 };
  const base = await git.writeCommit({ fs, gitdir, commit: { tree, parent: [], author, committer: author, message: 'base\n' } });
  const commit = await git.writeCommit({ fs, gitdir, commit: { tree, parent: [base], author, committer: author, message: 'pinned middle\n' } });
  const tip = await git.writeCommit({ fs, gitdir, commit: { tree, parent: [commit], author, committer: author, message: 'tip\n' } });
  await git.writeRef({ fs, gitdir, ref: 'refs/heads/main', value: tip });
  await git.setConfig({ fs, gitdir, path: 'uploadpack.allowReachableSHA1InWant', value: true });

  return v.parse(commitSchema, commit);
}

async function server(t: TestContext, mode = 'normal', entries?: TreeEntry[], content = yaml) {
  const root = await mkdtemp(join(tmpdir(), 'rule pack test '));
  let child: ChildProcess | undefined;
  let exited: Promise<unknown> | undefined;
  const stop = async () => {
    if (child?.connected) child.send('stop');
    if (exited) await exited;
  };
  t.after(async () => { await stop(); await rm(root, { recursive: true, force: true }); });
  const commit = await fixture(root, entries, content);
  const helper = join(root, 'server.cjs');
  await writeFile(helper, `
const http = require('node:http');
const middleware = require(process.argv[2])({root: process.argv[3], route: '/', glob: '*'});
const mode = process.argv[4];
let pending = [];
const server = http.createServer((req,res) => {
  process.send({kind:'request', method:req.method, url:req.url});
  const delegate = () => middleware(req,res,() => {res.statusCode=404;res.end();});
  if (mode === 'barrier' && req.method === 'POST') {
    pending.push(delegate);
    if (pending.length === 2) { const batch = pending; pending = []; for (const run of batch) run(); }
    return;
  }
  if (mode === 'stall') return;
  if (mode === 'reset') { req.socket.destroy(); return; }
  if (/^status-/.test(mode)) { res.statusCode=Number(mode.slice(7));res.setHeader('Location','/redirect-target');res.end('refused');return; }
  if (mode === 'empty') { res.end(); return; }
  if (mode === 'malformed') { res.end('not Git'); return; }
  if (mode === 'truncated' && req.method === 'POST') { res.end('0008NAK\\nPACK');return; }
  if (mode === 'get-limit' || (mode === 'post-limit' && req.method === 'POST')) { res.end(Buffer.alloc((mode === 'get-limit' ? 8 : 16)*1024*1024+1,120));return; }
  delegate();
});
server.listen(0,'127.0.0.1',() => process.send({kind:'ready',port:server.address().port}));
process.on('message',message => {if(message === 'stop') { server.close(() => process.disconnect());server.closeAllConnections(); }});
`);
  child = fork(helper, [createRequire(import.meta.url).resolve('git-http-mock-server/middleware.js'), join(root, 'fixtures'), mode], { cwd: root, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  exited = once(child, 'exit');
  const requests: unknown[] = [];
  child.on('message', message => { if (typeof message === 'object' && message && 'kind' in message && message.kind === 'request') requests.push(message); });
  const ready = v.parse(v.object({ kind: v.literal('ready'), port: v.number() }), (await once(child, 'message'))[0]);
  const url = `http://127.0.0.1:${ready.port}/rules.git`;
  const client = new Client({ repositoryUrl: url });
  const cacheRoot = join(root, 'cache');
  const curator = new Curator({ cacheRoot, client });
  const options = { commit, allowNetwork: true, signal: t.signal };

  return { root, url, client, cacheRoot, parent: join(cacheRoot, 'sublime-rules'), options, requests, stop, child, curator };
}

test('exact non-tip depth-one fetch, selected bytes, publication and stopped-server warm reuse', { timeout: 30000 }, async t => {
  const { root, options, client, parent, curator, stop } = await server(t);
  const { commit } = options;
  const dest = await mkdtemp(join(root, 'direct-'));
  await client.download({ ...options, dest });
  const gitdir = join(dest, 'download.git');
  assert.equal(await readFile(join(gitdir, 'shallow'), 'utf8'), commit + '\n');
  const pinned = await git.readCommit({ fs, gitdir, oid: commit });
  await assert.rejects(git.readCommit({ fs, gitdir, oid: pinned.commit.parent[0] }), { code: 'NotFoundError' });

  const directory = join(parent, commit);
  assert.deepEqual(await curator.import(options), { kind: 'ready', directory, commit, fetched: true });
  assert.deepEqual((await readdir(directory)).sort(), ['LICENSE', 'detection-rules', 'verified.json']);
  const marker = await readFile(join(directory, 'verified.json'), 'utf8');
  assert.deepEqual(JSON.parse(marker).files, expectedFiles);
  assert.equal(await readFile(join(directory, 'LICENSE'), 'utf8'), licence);
  assert.equal(await readFile(join(directory, 'detection-rules/test.yml'), 'utf8'), yaml);
  await stop();
  assert.deepEqual(await curator.import({ ...options, allowNetwork: false }), { kind: 'ready', directory, commit, fetched: false });
  assert.equal(await readFile(join(directory, 'verified.json'), 'utf8'), marker);
  assert.deepEqual(await readdir(parent), [commit]);
});

test('transport statuses, empty versus malformed 200, and counted caps', { timeout: 60000 }, async t => {
  for (const [mode, reason] of [['empty', 'download_failed'], ['malformed', 'verification_failed'], ['truncated', 'verification_failed'], ['status-302', 'download_failed'], ['status-403', 'rate_limited'], ['status-429', 'rate_limited'], ['status-404', 'download_failed'], ['reset', 'download_failed'], ['get-limit', 'limit_exceeded'], ['post-limit', 'limit_exceeded']]) {
    await t.test(mode, async t => {
      const { curator, options, parent, requests } = await server(t, mode);
      assert.deepEqual(await curator.import(options), { kind: 'unavailable', reason });
      assert.deepEqual(await readdir(parent), []);
      if (mode === 'status-302') assert.equal(requests.length, 1);
    });
  }
});

test('permission, cancellation and timeout without partial publication', { timeout: 30000 }, async t => {
  const { curator, options, client, root, requests, child, parent } = await server(t, 'stall');
  await assert.rejects(new Client({ repositoryUrl: 'invalid' }).download({ ...options, dest: root }), { reason: 'download_failed' });
  await assert.rejects(client.download({ ...options, allowNetwork: false, dest: root }), { reason: 'offline' });
  assert.deepEqual(await curator.import({ ...options, allowNetwork: false }), { kind: 'unavailable', reason: 'offline' });
  assert.equal(requests.length, 0);
  const controller = new AbortController();
  const requested = once(child, 'message', { signal: t.signal });
  const request = curator.import({ ...options, signal: controller.signal });
  await requested;
  controller.abort();
  assert.deepEqual(await request, { kind: 'unavailable', reason: 'cancelled' });
  assert.deepEqual(await curator.import({ ...options, signal: AbortSignal.timeout(150) }), { kind: 'unavailable', reason: 'timeout' });
  assert.deepEqual(await readdir(parent), []);
});

for (const reason of ['cancelled', 'verification_failed']) {
  test(`no publication or staging residue after download: ${reason}`, { timeout: 30000 }, async t => {
    const { curator, options, client, parent } = await server(t);
    const controller = new AbortController();
    const download = client.download.bind(client);
    t.mock.method(client, 'download', async (request: Parameters<Client['download']>[0]) => {
      const pack = await download(request);
      if (reason === 'cancelled') controller.abort();
      else await writeFile(join(pack.directory, 'LICENSE'), 'changed');

      return pack;
    });
    assert.deepEqual(await curator.import({ ...options, signal: controller.signal }), { kind: 'unavailable', reason });
    assert.deepEqual(await readdir(parent), []);
  });
}

test('selected mode, path and file limits from actual Git trees', { timeout: 60000 }, async t => {
  const rule: TreeEntry = { mode: '100644', path: 'test.yml', oid: expectedFiles['detection-rules/test.yml'], type: 'blob' };

  for (const [name, entries] of [
    ['no rules', []],
    ['duplicate', [rule, rule]],
    ['symlink', [{ ...rule, mode: '120000' }]],
    ['submodule', [{ mode: '160000', path: 'test.yml', oid: 'a'.repeat(40), type: 'commit' }]],
    ['drive', [{ ...rule, path: 'C:test.yml' }]],
    ['backslash', [{ ...rule, path: 'a\\test.yml' }]],
  ] satisfies [string, TreeEntry[]][]) {
    await t.test(name, async t => {
      const { curator, options, parent } = await server(t, 'normal', entries);
      assert.deepEqual(await curator.import(options), { kind: 'unavailable', reason: 'verification_failed' });
      assert.deepEqual(await readdir(parent), []);
    });
  }

  for (const [count, size] of [[8192, 1], [64, 1024 * 1024], [1, 1024 * 1024 + 1]]) {
    await t.test(`rejects ${count} rules of ${size} bytes plus the licence`, async t => {
      const content = 'x'.repeat(size);
      const oid = await gitBlobHash(Buffer.from(content));
      const entries = Array.from({ length: count }, (_, index) => ({ ...rule, oid, path: `${index}.yml` }));
      const { curator, options, parent } = await server(t, 'normal', entries, content);
      assert.deepEqual(await curator.import(options), { kind: 'unavailable', reason: 'limit_exceeded' });
      assert.deepEqual(await readdir(parent), []);
    });
  }

  await t.test('accepts a file exactly at the byte limit', async t => {
    const { curator, options } = await server(t, 'normal', undefined, 'x'.repeat(1024 * 1024));
    const result = await curator.import(options);
    assert.equal(result.kind, 'ready');
    assert.equal((await readFile(join(result.directory, 'detection-rules/test.yml'))).byteLength, 1024 * 1024);
  });
});

function acquisitionChild(t: TestContext, { cacheRoot, url, options }: Awaited<ReturnType<typeof server>>) {
  const script = `
import { Curator } from ${JSON.stringify(new URL('../installation/curator.ts', import.meta.url).href)};
import { Client } from ${JSON.stringify(new URL('./client.ts', import.meta.url).href)};
const [cacheRoot, repositoryUrl, commit] = process.argv.slice(1);
const curator = new Curator({ cacheRoot, client: new Client({ repositoryUrl }) });
process.send(await curator.import({ commit, allowNetwork: true, signal: new AbortController().signal }));
process.disconnect();
`;
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script, cacheRoot, url, options.commit], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(child, 'exit');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await exited; });

  return { child, exited, result: once(child, 'message') };
}

test('two actual processes publish one winner through a response barrier', { timeout: 30000 }, async t => {
  const setup = await server(t, 'barrier');
  const first = acquisitionChild(t, setup);
  const second = acquisitionChild(t, setup);
  const results = (await Promise.all([first.result, second.result])).map(([message]) => message);
  await Promise.all([first.exited, second.exited]);
  const { commit } = setup.options;
  const directory = join(setup.parent, commit);
  const winner = { kind: 'ready', directory, commit, fetched: true };
  assert.deepEqual(new Set(results), new Set([winner, { ...winner, fetched: false }]));
  assert.equal(await readFile(join(directory, 'detection-rules/test.yml'), 'utf8'), yaml);
  assert.deepEqual(await readdir(setup.parent), [commit]);
});

test('SIGKILL stage remains ignored and unpublished', { timeout: 30000 }, async t => {
  const setup = await server(t, 'stall');
  const requested = once(setup.child, 'message', { signal: t.signal });
  const worker = acquisitionChild(t, setup);
  await requested;
  worker.child.kill('SIGKILL');
  await worker.exited;
  const entries = await readdir(setup.parent);
  assert.equal(entries.length, 1);
  assert.match(entries[0], /^\.stage-/);
  assert.deepEqual(await setup.curator.import({ ...setup.options, allowNetwork: false }), { kind: 'unavailable', reason: 'offline' });
  assert.deepEqual(await readdir(setup.parent), entries);
});
