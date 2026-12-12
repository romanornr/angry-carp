import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fork, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import git, { type TreeEntry } from 'isomorphic-git';
import * as v from 'valibot';
import { Client } from './client.ts';
import { Curator } from '../installation/curator.ts';
import { commitSchema, gitBlobHash, PackError } from '../description.ts';

const pin = v.parse(commitSchema, 'e55306ce48035e4811b61e618b95f2044b65f763');
const yaml = 'name: test rule\ndetection: true\n';
const licence = 'Synthetic test licence\n';
const expectedFiles = { LICENSE: 'fd4ccf48a4a0811fa4a7709f1e8d484fa29c987b', 'detection-rules/test.yml': '6057ed7616714309c6e3af703bd616bf0b08c034' };
const options = { commit: pin, allowNetwork: true, signal: new AbortController().signal };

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
  const version = spawnSync('git', ['--version'], { encoding: 'utf8' });
  assert.equal(version.status, 0, `Git preflight: ${version.error?.message ?? version.stderr}`);
  const help = spawnSync('git-upload-pack', ['-h'], { env: {}, encoding: 'utf8' });
  assert.equal(help.status, 0, `git-upload-pack preflight with empty env: ${help.error?.message ?? help.stderr}`);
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
  child = fork(helper, [createRequire(import.meta.url).resolve('git-http-mock-server/middleware.js'), join(root, 'fixtures'), mode], { cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout?.resume();
  child.stderr?.resume();
  exited = once(child, 'exit');
  const requests: unknown[] = [];
  child.on('message', message => { if (typeof message === 'object' && message && 'kind' in message && message.kind === 'request') requests.push(message); });
  const ready = v.parse(v.object({ kind: v.literal('ready'), port: v.number() }), (await once(child, 'message'))[0]);
  const url = `http://127.0.0.1:${ready.port}/rules.git`;
  const client = new Client({ repositoryUrl: url });
  const cacheRoot = join(root, 'cache');

  return { root, url, client, cacheRoot, commit, requests, stop, child, curator: new Curator({ cacheRoot, client }) };
}

test('exact non-tip depth-one fetch, selected bytes, publication and stopped-server warm reuse', { timeout: 30000 }, async t => {
  const setup = await server(t);
  assert.equal(setup.commit, pin);
  const downloaded = await setup.client.download({ ...options, dest: join(setup.root, 'direct') });
  const gitdir = join(downloaded.tempDir, 'download.git');
  assert.equal(await readFile(join(gitdir, 'shallow'), 'utf8'), pin + '\n');
  const { commit } = await git.readCommit({ fs, gitdir, oid: pin });
  assert.equal(commit.parent.length, 1);
  await assert.rejects(git.readCommit({ fs, gitdir, oid: commit.parent[0] }), { code: 'NotFoundError' });
  assert.deepEqual(downloaded.files, expectedFiles);
  assert.equal(await readFile(join(downloaded.directory, 'detection-rules/test.yml'), 'utf8'), yaml);
  await rm(downloaded.tempDir, { recursive: true });
  const result = await setup.curator.import(options);
  assert.deepEqual(result, { kind: 'ready', directory: join(setup.cacheRoot, 'sublime-rules', pin), commit: pin, fetched: true });
  assert.equal(result.kind, 'ready');
  if (result.kind !== 'ready') return;
  assert.deepEqual((await readdir(result.directory)).sort(), ['LICENSE', 'detection-rules', 'verified.json']);
  const marker = await readFile(join(result.directory, 'verified.json'), 'utf8');
  assert.deepEqual(JSON.parse(marker).files, expectedFiles);
  assert.equal(await readFile(join(result.directory, 'LICENSE'), 'utf8'), licence);
  await setup.stop();
  assert.deepEqual(await setup.curator.import({ ...options, allowNetwork: false }), { ...result, fetched: false });
  assert.equal(await readFile(join(result.directory, 'verified.json'), 'utf8'), marker);
  assert.deepEqual(await readdir(join(setup.cacheRoot, 'sublime-rules')), [pin]);
});

test('transport statuses, empty versus malformed 200, and counted caps', { timeout: 60000 }, async t => {
  for (const [mode, reason] of [['empty', 'download_failed'], ['malformed', 'verification_failed'], ['truncated', 'verification_failed'], ['status-302', 'download_failed'], ['status-403', 'rate_limited'], ['status-429', 'rate_limited'], ['status-404', 'download_failed'], ['reset', 'download_failed'], ['get-limit', 'limit_exceeded'], ['post-limit', 'limit_exceeded']]) {
    await t.test(mode, async t => {
      const setup = await server(t, mode);
      assert.deepEqual(await setup.curator.import(options), { kind: 'unavailable', reason });
      assert.deepEqual(await readdir(join(setup.cacheRoot, 'sublime-rules')), []);
      if (mode === 'status-302') assert.equal(setup.requests.length, 1);
    });
  }
});

test('permission, cancellation and timeout without partial publication', { timeout: 30000 }, async t => {
  const setup = await server(t, 'stall');
  assert.deepEqual(await setup.curator.import({ ...options, allowNetwork: false }), { kind: 'unavailable', reason: 'offline' });
  await assert.rejects(setup.client.download({ ...options, allowNetwork: false, dest: join(setup.root, 'direct') }), error => error instanceof PackError && error.reason === 'offline');
  assert.deepEqual(await setup.curator.import({ ...options, signal: AbortSignal.abort() }), { kind: 'unavailable', reason: 'cancelled' });
  assert.deepEqual(await setup.curator.import({ ...options, signal: AbortSignal.timeout(150) }), { kind: 'unavailable', reason: 'timeout' });
  const controller = new AbortController();
  const request = setup.curator.import({ ...options, signal: controller.signal });
  const timer = setTimeout(() => controller.abort(), 150);
  t.after(() => clearTimeout(timer));
  assert.deepEqual(await request, { kind: 'unavailable', reason: 'cancelled' });
  assert.deepEqual(await readdir(join(setup.cacheRoot, 'sublime-rules')), []);
});

test('cancellation after download leaves no published pack or staging directory', async t => {
  const setup = await server(t);
  const controller = new AbortController();
  const download = setup.client.download.bind(setup.client);
  t.mock.method(setup.client, 'download', async (request: Parameters<Client['download']>[0]) => {
    const pack = await download(request);
    controller.abort();

    return pack;
  });
  assert.deepEqual(await setup.curator.import({ ...options, signal: controller.signal }), { kind: 'unavailable', reason: 'cancelled' });
  assert.deepEqual(await readdir(join(setup.cacheRoot, 'sublime-rules')), []);
});

test('selected mode, path and file limits from actual Git trees', { timeout: 60000 }, async t => {
  const rule: TreeEntry = { mode: '100644', path: 'test.yml', oid: expectedFiles['detection-rules/test.yml'], type: 'blob' };

  for (const [name, entries] of [
    ['no rules', []],
    ['duplicate', [rule, rule]],
    ['symlink', [{ ...rule, mode: '120000' }]],
    ['submodule', [{ mode: '160000', path: 'test.yml', oid: pin, type: 'commit' }]],
    ['drive', [{ ...rule, path: 'C:test.yml' }]],
    ['backslash', [{ ...rule, path: 'a\\test.yml' }]],
  ] satisfies [string, TreeEntry[]][]) {
    await t.test(name, async t => {
      const setup = await server(t, 'normal', entries);
      assert.deepEqual(await setup.curator.import({ ...options, commit: setup.commit }), { kind: 'unavailable', reason: 'verification_failed' });
      assert.deepEqual(await readdir(join(setup.cacheRoot, 'sublime-rules')), []);
    });
  }

  for (const [count, size] of [[8192, 1], [64, 1024 * 1024]]) {
    await t.test(`${count} rules plus the licence exceed the pack limit`, async t => {
      const content = 'x'.repeat(size);
      const oid = await gitBlobHash(Buffer.from(content));
      const entries = Array.from({ length: count }, (_, index) => ({ ...rule, oid, path: `${index}.yml` }));
      const setup = await server(t, 'normal', entries, content);
      assert.deepEqual(await setup.curator.import({ ...options, commit: setup.commit }), { kind: 'unavailable', reason: 'limit_exceeded' });
      assert.deepEqual(await readdir(join(setup.cacheRoot, 'sublime-rules')), []);
    });
  }

  for (const size of [1024 * 1024, 1024 * 1024 + 1]) {
    await t.test(`file bytes ${size}`, async t => {
      const setup = await server(t, 'normal', undefined, 'x'.repeat(size));
      const result = await setup.curator.import({ ...options, commit: setup.commit });
      if (size > 1024 * 1024) assert.deepEqual(result, { kind: 'unavailable', reason: 'limit_exceeded' });
      else {
        assert.equal(result.kind, 'ready');
        if (result.kind === 'ready') assert.equal((await readFile(join(result.directory, 'detection-rules/test.yml'))).byteLength, 1024 * 1024);
      }
    });
  }
});

test('same-process competing downloads publish once', { timeout: 30000 }, async t => {
  const setup = await server(t, 'barrier');
  const results = await Promise.all([setup.curator.import(options), setup.curator.import(options)]);
  assert.equal(results.filter(result => result.kind === 'ready' && result.fetched).length, 1);
  assert.equal(results.filter(result => result.kind === 'ready').length, 2);
  assert.equal(await readFile(join(setup.cacheRoot, 'sublime-rules', pin, 'detection-rules/test.yml'), 'utf8'), yaml);
  assert.deepEqual(await readdir(join(setup.cacheRoot, 'sublime-rules')), [pin]);
});

async function acquisitionChild(t: TestContext, root: string, cacheRoot: string, url: string) {
  const helper = join(root, 'acquire.mjs');
  await writeFile(helper, `import {Curator} from ${JSON.stringify(new URL('../installation/curator.ts', import.meta.url).href)};\nimport {Client} from ${JSON.stringify(new URL('./client.ts', import.meta.url).href)};\nconst result=await new Curator({cacheRoot:process.argv[2],client:new Client({repositoryUrl:process.argv[3]})}).import({commit:${JSON.stringify(pin)},allowNetwork:true,signal:new AbortController().signal});process.send(result);process.disconnect();\n`);
  const child = fork(helper, [cacheRoot, url], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const exited = once(child, 'exit');
  child.stdout?.resume();
  child.stderr?.resume();
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await exited; });

  return { child, exited, result: once(child, 'message') };
}

test('two actual processes publish one winner through a response barrier', { timeout: 30000 }, async t => {
  const setup = await server(t, 'barrier');
  const first = await acquisitionChild(t, setup.root, setup.cacheRoot, setup.url);
  const second = await acquisitionChild(t, setup.root, setup.cacheRoot, setup.url);
  const results = (await Promise.all([first.result, second.result])).map(result => v.parse(v.object({ kind: v.literal('ready'), commit: commitSchema, fetched: v.boolean() }), result[0]));
  await Promise.all([first.exited, second.exited]);
  assert.deepEqual(results.map(result => result.fetched).sort(), [false, true]);
  assert.equal(await readFile(join(setup.cacheRoot, 'sublime-rules', pin, 'detection-rules/test.yml'), 'utf8'), yaml);
  assert.deepEqual(await readdir(join(setup.cacheRoot, 'sublime-rules')), [pin]);
});

test('SIGKILL stage remains ignored and unpublished', { timeout: 30000 }, async t => {
  const setup = await server(t, 'stall');
  const requested = once(setup.child, 'message', { signal: t.signal });
  const worker = await acquisitionChild(t, setup.root, setup.cacheRoot, setup.url);
  await requested;
  worker.child.kill('SIGKILL');
  await worker.exited;
  const entries = await readdir(join(setup.cacheRoot, 'sublime-rules'));
  assert.equal(entries.length, 1);
  assert.match(entries[0], /^\.stage-/);
  assert.deepEqual(await setup.curator.import({ ...options, allowNetwork: false }), { kind: 'unavailable', reason: 'offline' });
  assert.deepEqual(await readdir(join(setup.cacheRoot, 'sublime-rules')), entries);
});
