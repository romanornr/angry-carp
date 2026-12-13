import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import git, { type TreeEntry } from 'isomorphic-git';
import * as v from 'valibot';
import { acquireRulePack, type RulePackFailure } from './acquire.ts';
import { commitSchema } from './description.ts';
import { download } from './download.ts';

const upstream = 'https://github.com/sublime-security/sublime-rules.git';
const yaml = 'name: test rule\ndetection: true\n';
const licence = 'Synthetic test licence\n';
const expectedFiles = { LICENSE: 'fd4ccf48a4a0811fa4a7709f1e8d484fa29c987b', 'detection-rules/test.yml': '6057ed7616714309c6e3af703bd616bf0b08c034' };
const rule: TreeEntry = { mode: '100644', path: 'test.yml', oid: expectedFiles['detection-rules/test.yml'], type: 'blob' };
const middleware: (config: { root: string; route: string; glob: string }) => RequestListener = createRequire(import.meta.url)('git-http-mock-server/middleware.js');
execFileSync('git-upload-pack', ['-h'], { env: {} });

const root = await mkdtemp(join(tmpdir(), 'rule pack test '));
after(() => rm(root, { recursive: true, force: true }));
const defaultRepo = await fixture(root);

type Rules = TreeEntry[] | { count: number; bytes: number };

async function fixture(root: string, files: Rules = [rule]) {
  const repo = { fs, gitdir: join(root, 'rules.git') };
  await git.init({ ...repo, bare: true, defaultBranch: 'main' });
  const content = Array.isArray(files) ? Buffer.from(yaml) : Buffer.alloc(files.bytes, 'x');
  const oid = await git.writeBlob({ ...repo, blob: content });
  const entries = Array.isArray(files) ? files : Array.from({ length: files.count }, (_, index) => ({ ...rule, oid, path: `${index}.yml` }));
  const license = await git.writeBlob({ ...repo, blob: Buffer.from(licence) });
  const rules = await git.writeTree({ ...repo, tree: entries });
  const tree = await git.writeTree({ ...repo, tree: [{ mode: '100644', path: 'LICENSE', oid: license, type: 'blob' }, { mode: '040000', path: 'detection-rules', oid: rules, type: 'tree' }] });
  const author = { name: 'Rule test', email: 'test@example.invalid', timestamp: 1700000000, timezoneOffset: 0 };
  const writeCommit = (message: string, parent: string[]) => git.writeCommit({ ...repo, commit: { tree, parent, author, committer: author, message } });
  const base = await writeCommit('base', []);
  const commit = await writeCommit('pinned middle', [base]);
  const tip = await writeCommit('tip', [commit]);
  await git.writeRef({ ...repo, ref: 'refs/heads/main', value: tip });
  await git.setConfig({ ...repo, path: 'uploadpack.allowReachableSHA1InWant', value: true });

  return { commit: v.parse(commitSchema, commit), serve: middleware({ root, route: '/', glob: '*' }) };
}

function onPost(reply: RequestListener): RequestListener {
  return (req, res) => {
    if (req.method === 'POST') reply(req, res);
    else defaultRepo.serve(req, res);
  };
}

async function server(t: TestContext, source: RequestListener | Rules = defaultRepo.serve) {
  const cacheRoot = await mkdtemp(join(root, 'cache-'));
  const { commit, serve } = typeof source === 'function' ? { commit: defaultRepo.commit, serve: source } : await fixture(cacheRoot, source);
  const requests: string[] = [];
  const http = createServer((req, res) => {
    requests.push(req.url ?? '');
    serve(req, res);
  });
  t.after(() => { http.close(); http.closeAllConnections(); });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening', { signal: t.signal });
  const address = http.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/rules.git`;
  const send = fetch;
  t.mock.method(globalThis, 'fetch', (input: string, init: RequestInit) => {
    assert.ok(input.startsWith(upstream + '/'));
    assert.equal(init.redirect, 'manual');
    assert.equal(init.credentials, 'omit');

    return send(url + input.slice(upstream.length), init);
  });
  const options = { cacheRoot, commit, allowNetwork: true, signal: t.signal };

  return { url, parent: join(cacheRoot, 'sublime-rules'), options, requests, http };
}

test('a depth-one download includes the pinned non-tip commit and excludes its parent', { timeout: 30000 }, async t => {
  const { options: { commit, cacheRoot: stage, signal } } = await server(t);
  await download({ commit, stage, signal });
  const gitdir = join(stage, 'download.git');
  assert.equal(await readFile(join(gitdir, 'shallow'), 'utf8'), commit + '\n');
  const pinned = await git.readCommit({ fs, gitdir, oid: commit });
  await assert.rejects(git.readCommit({ fs, gitdir, oid: pinned.commit.parent[0] }), { code: 'NotFoundError' });
});

const discovery = ['/rules.git/info/refs?service=git-upload-pack'];
const fullFetch = [...discovery, '/rules.git/git-upload-pack'];

function testRejection(name: string, source: RequestListener | Rules, reason: RulePackFailure['reason'], expected = fullFetch) {
  test(name, { timeout: 30000 }, async t => {
    const { options, parent, requests } = await server(t, source);
    assert.deepEqual(await acquireRulePack(options), { kind: 'unavailable', reason });
    assert.deepEqual(await readdir(parent), []);
    assert.deepEqual(requests, expected);
  });
}

for (const [status, reason] of [[302, 'download_failed'], [403, 'rate_limited'], [429, 'rate_limited'], [404, 'download_failed']] satisfies [number, RulePackFailure['reason']][]) {
  testRejection(`Git transport rejects ${status}`, (_, res) => res.writeHead(status, { Location: '/redirect-target' }).end('refused'), reason, discovery);
}

testRejection('Git transport rejects empty responses', (_, res) => res.end(), 'download_failed', discovery);
testRejection('Git transport rejects malformed responses', (_, res) => res.end('not Git'), 'verification_failed', discovery);
testRejection('Git transport rejects truncated packs', onPost((_, res) => res.end('0008NAK\nPACK')), 'verification_failed');
testRejection('Git transport rejects a reset', req => req.socket.destroy(), 'download_failed', discovery);
testRejection('Git transport caps GET', (_, res) => res.end(Buffer.alloc(8 * 1024 * 1024 + 1)), 'limit_exceeded', discovery);
testRejection('Git transport caps POST', onPost((_, res) => res.end(Buffer.alloc(16 * 1024 * 1024 + 1))), 'limit_exceeded');

testRejection('no rules', [], 'verification_failed');
testRejection('duplicate rule', [rule, rule], 'verification_failed');
testRejection('symlink rule', [{ ...rule, mode: '120000' }], 'verification_failed');
testRejection('submodule rule', [{ ...rule, mode: '160000', type: 'commit', oid: 'a'.repeat(40) }], 'verification_failed');
testRejection('backslash in rule path', [{ ...rule, path: 'a\\test.yml' }], 'verification_failed');
testRejection('too many files including the licence', { count: 8192, bytes: 1 }, 'limit_exceeded');
testRejection('too many bytes including the licence', { count: 64, bytes: 1024 * 1024 }, 'limit_exceeded');
testRejection('a rule exceeds the byte limit', { count: 1, bytes: 1024 * 1024 + 1 }, 'limit_exceeded');

test('accepts a file exactly at the byte limit', { timeout: 30000 }, async t => {
  const { options } = await server(t, { count: 1, bytes: 1024 * 1024 });
  const result = await acquireRulePack(options);
  assert.equal(result.kind, 'ready');
  assert.equal((await readFile(join(result.directory, 'detection-rules/0.yml'))).byteLength, 1024 * 1024);
});

test('offline misses never connect and interrupted transfers leave no stage', { timeout: 30000 }, async t => {
  const { options, requests, http, parent } = await server(t, () => {});
  const offline = { ...options, allowNetwork: false };
  const pending = acquireRulePack(offline);
  offline.allowNetwork = true;
  assert.deepEqual(await pending, { kind: 'unavailable', reason: 'offline' });
  assert.equal(requests.length, 0);
  const controller = new AbortController();
  const requested = once(http, 'request', { signal: t.signal });
  const request = acquireRulePack({ ...options, signal: controller.signal });
  await requested;
  controller.abort();
  assert.deepEqual(await request, { kind: 'unavailable', reason: 'cancelled' });
  assert.deepEqual(await acquireRulePack({ ...options, signal: AbortSignal.timeout(150) }), { kind: 'unavailable', reason: 'timeout' });
  assert.deepEqual(await readdir(parent), []);
});

for (const [event, reason] of [['cancel', 'cancelled'], ['LICENSE', 'verification_failed'], ['verified.json', 'verification_failed']]) {
  test(`no publication or staging residue after download: ${event}`, { timeout: 30000 }, async t => {
    const { options, parent } = await server(t);
    const controller = new AbortController();
    const { writeFile } = fs.promises;
    t.mock.method(fs.promises, 'writeFile', async (...args: Parameters<typeof writeFile>) => {
      await writeFile(...args);
      const [path] = args;
      if (typeof path !== 'string' || !path.endsWith('verified.json')) return;
      if (event === 'cancel') controller.abort();
      else await fs.promises.appendFile(join(dirname(path), event), ' ');
    });
    assert.deepEqual(await acquireRulePack({ ...options, signal: controller.signal }), { kind: 'unavailable', reason });
    assert.deepEqual(await readdir(parent), []);
  });
}

function acquisitionChild(t: TestContext, { url, options }: Awaited<ReturnType<typeof server>>) {
  const script = `
import { acquireRulePack } from ${JSON.stringify(new URL('./acquire.ts', import.meta.url).href)};
const [cacheRoot, url, commit] = process.argv.slice(1);
const send = fetch;
globalThis.fetch = (input, init) => send(url + input.slice(${upstream.length}), init);
process.send(await acquireRulePack({ cacheRoot, commit, allowNetwork: true, signal: new AbortController().signal }));
process.disconnect();
`;
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script, options.cacheRoot, url, options.commit], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(child, 'exit');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await exited; });

  return { child, exited, result: once(child, 'message') };
}

test('two processes publish one complete pack and reuse it with the server stopped', { timeout: 30000 }, async t => {
  const pending: (() => void)[] = [];
  const setup = await server(t, onPost((req, res) => {
    pending.push(() => defaultRepo.serve(req, res));
    if (pending.length === 2) pending.forEach(run => run());
  }));
  const first = acquisitionChild(t, setup);
  const second = acquisitionChild(t, setup);
  const results = (await Promise.all([first.result, second.result])).map(([message]) => message);
  assert.deepEqual(await Promise.all([first.exited, second.exited]), [[0, null], [0, null]]);
  const { commit } = setup.options;
  const directory = join(setup.parent, commit);
  const winner = { kind: 'ready', directory, commit, fetched: true };
  const cached = { ...winner, fetched: false };
  assert.deepEqual(new Set(results), new Set([winner, cached]));
  assert.deepEqual(await readdir(setup.parent), [commit]);
  assert.deepEqual((await readdir(directory)).sort(), ['LICENSE', 'detection-rules', 'verified.json']);
  const marker = await readFile(join(directory, 'verified.json'), 'utf8');
  assert.deepEqual(JSON.parse(marker).files, expectedFiles);
  assert.equal(await readFile(join(directory, 'LICENSE'), 'utf8'), licence);
  assert.equal(await readFile(join(directory, 'detection-rules/test.yml'), 'utf8'), yaml);

  setup.http.close();
  assert.deepEqual(await acquireRulePack({ ...setup.options, allowNetwork: false }), cached);
  assert.equal(await readFile(join(directory, 'verified.json'), 'utf8'), marker);
});

test('SIGKILL stage remains ignored and unpublished', { timeout: 30000 }, async t => {
  const setup = await server(t, () => {});
  const requested = once(setup.http, 'request', { signal: t.signal });
  const worker = acquisitionChild(t, setup);
  await requested;
  worker.child.kill('SIGKILL');
  await worker.exited;
  const entries = await readdir(setup.parent);
  assert.equal(entries.length, 1);
  assert.match(entries[0], /^\.stage-/);
  assert.deepEqual(await acquireRulePack({ ...setup.options, allowNetwork: false }), { kind: 'unavailable', reason: 'offline' });
  assert.deepEqual(await readdir(setup.parent), entries);
});
