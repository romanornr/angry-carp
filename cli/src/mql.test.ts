import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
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
  const displayed = await run(process.execPath, [...args, ...ruleArgs, '--mql-engine', executable, '--direction', 'inbound', '--json', privateOutput]);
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

  await assert.rejects(run(process.execPath, [...args, '--direction', 'inbound']), (error: unknown) => {
    assert.ok(error instanceof Error && 'code' in error && 'stdout' in error);
    assert.equal(error.code, 2);
    assert.equal(error.stdout, '');

    return true;
  });
});
