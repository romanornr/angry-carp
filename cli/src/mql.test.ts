import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { gitBlobHash, pinnedSublimeRules } from '@angry-carp/core/node/rule-pack';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

test('CLI executes local rules, saves private details, discloses counts, and preserves completed analysis on engine failure', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'angry-carp-cli-rules-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const executable = join(folder, 'engine');
  await run('go', ['build', '-o', executable, './cmd/mql-engine'], { cwd: fileURLToPath(new URL('../../mql', import.meta.url)),
    timeout: 120_000, env: { ...process.env, GOCACHE: join(tmpdir(), 'angry-carp-go-cache'), GOTELEMETRY: 'off' } });
  const input = join(folder, 'sample.eml');
  const privateOutput = join(folder, 'private.json');
  await writeFile(input, 'From: Person <sender@example.com>\r\n\r\nhttps://example.com/redirect/redirect/?private-token=1');
  const args = [fileURLToPath(new URL('../dist/main.js', import.meta.url)), 'analyze', input, '--offline'];
  const ruleArgs = ['--mql-rules', fileURLToPath(new URL('../../mql/testdata/upstream', import.meta.url)), '--mql-revision', 'local'];
  const unavailableCache = join(folder, 'unavailable-cache');
  await writeFile(unavailableCache, 'not a directory');
  const displayed = await run(process.execPath, [...args, ...ruleArgs, '--mql-engine', executable, '--direction', 'inbound', '--json', privateOutput], { env: { ...process.env, ANGRY_CARP_CACHE_DIR: unavailableCache } });
  assert.match(displayed.stdout, /Imported rules: 1 matched, 5 did not match/);
  assert.doesNotMatch(displayed.stdout + displayed.stderr, /private-token/);
  const saved = JSON.parse(await readFile(privateOutput, 'utf8'));
  assert.equal(saved.mqlEvaluation.report.results.filter((item: { kind: string }) => item.kind === 'match').length, 1);
  assert.match(await readFile(privateOutput, 'utf8'), /private-token/);
  const unknown = await run(process.execPath, [...args, ...ruleArgs, '--mql-engine', executable, '--format', 'json']);
  assert.equal(JSON.parse(unknown.stdout).analysis.mqlEvaluation.counts.incomplete, 6);

  await assert.rejects(run(process.execPath, [...args, ...ruleArgs, '--mql-engine', join(folder, 'missing')]), (error: unknown) => {
    assert.ok(error instanceof Error && 'code' in error && 'stdout' in error);
    assert.equal(error.code, 1);
    assert.match(String(error.stdout), /Requested rule evaluation failed: process_failure/);
    assert.match(String(error.stdout), /No email link was opened/);

    return true;
  });

  const cache = join(folder, 'cache with spaces');
  const commit = pinnedSublimeRules().commit;
  const pack = join(cache, 'sublime-rules', commit);
  await mkdir(join(pack, 'detection-rules'), { recursive: true });
  const rule = await readFile(new URL('../../mql/testdata/upstream/link_redirect_redirect.yml', import.meta.url));
  const licence = Buffer.from('synthetic licence');
  await writeFile(join(pack, 'detection-rules', 'link_redirect_redirect.yml'), rule);
  await writeFile(join(pack, 'LICENSE'), licence);
  await writeFile(join(pack, 'verified.json'), JSON.stringify({ commit, verifiedAt: new Date().toISOString(), files: { LICENSE: await gitBlobHash(licence), 'detection-rules/link_redirect_redirect.yml': await gitBlobHash(rule) } }));
  const pinned = await run(process.execPath, [...args, '--mql-engine', executable, '--direction', 'inbound', '--json', join(folder, 'pinned.json')], { env: { ...process.env, ANGRY_CARP_CACHE_DIR: cache } });
  assert.match(pinned.stdout, /Imported rules: 1 matched/);
  assert.match(await readFile(join(folder, 'pinned.json'), 'utf8'), new RegExp(commit));
  const emptyCache = join(folder, 'empty-cache');

  for (const extras of [[], ['--mql-rules', ruleArgs[1]], ['--mql-revision', 'local']]) {
    await assert.rejects(run(process.execPath, [...args, '--mql-engine', executable, ...extras], { env: { ...process.env, ANGRY_CARP_CACHE_DIR: emptyCache } }), (error: unknown) => {
      assert.ok(error instanceof Error && 'code' in error && 'stdout' in error && 'stderr' in error);
      assert.equal(error.code, 2);
      assert.equal(error.stdout, '');
      if (extras.length === 0) assert.match(String(error.stderr), /Sublime rules unavailable \(offline\)/);
      else assert.match(String(error.stderr), /Supply --mql-rules and --mql-revision together for local rules/);

      return true;
    });
  }

  let requests = 0;
  const server = createServer((_, response) => { requests++; response.end('{}'); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const preload = join(folder, 'count-network.mjs');
  await writeFile(preload, `const original = globalThis.fetch; globalThis.fetch = () => original('http://127.0.0.1:${address.port}/');`);

  await assert.rejects(run(process.execPath, ['--import', preload, ...args.filter(arg => arg !== '--offline'), '--mql-engine', executable, '--output', privateOutput], { env: { ...process.env, ANGRY_CARP_CACHE_DIR: emptyCache } }), (error: unknown) => {
    assert.ok(error instanceof Error && 'code' in error && 'stderr' in error);
    assert.equal(error.code, 2);
    assert.match(String(error.stderr), /Output already exists/);

    return true;
  });
  assert.equal(requests, 0);

  await assert.rejects(run(process.execPath, [...args, '--direction', 'inbound']), (error: unknown) => {
    assert.ok(error instanceof Error && 'code' in error && 'stdout' in error);
    assert.equal(error.code, 2);
    assert.equal(error.stdout, '');

    return true;
  });
});
