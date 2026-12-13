import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const executable = fileURLToPath(new URL('node_modules/konsistent/dist/cli.js', root));
const config = fileURLToPath(new URL('konsistent.json', root));

test('structural lint accepts present files and rejects each missing guide or regression file', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'angry-carp-conventions-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cases = [
    ['core/README.md', 'workspace-usage-guides'],
    ['cli/README.md', 'workspace-usage-guides'],
    ['flue/README.md', 'workspace-usage-guides'],
    ['tools/jev/README.md', 'workspace-usage-guides'],
    ['core/src/email-analysis/routing.test.ts', 'source-modules-have-tests'],
    ['core/src/lookups/request-json.test.ts', 'source-modules-have-tests'],
    ['core/src/email-analysis/analysis-output.test.ts', 'boundary-regression-files'],
    ['core/src/reporting/report-preparation.test.ts', 'boundary-regression-files'],
  ];

  function contents(file) {
    return file.endsWith('.test.ts') ? `import './${file.split('/').at(-1).replace('.test.ts', '.ts')}';\n` : '';
  }

  for (const [file] of cases) {
    await mkdir(dirname(join(directory, file)), { recursive: true });
    await writeFile(join(directory, file), contents(file));
    if (file.endsWith('.test.ts')) await writeFile(join(directory, file.replace('.test.ts', '.ts')), 'export {};\n');
  }

  function check() {
    return spawnSync(process.execPath, [executable, 'check', '--config-path', config, '--format', 'json'], {
      cwd: directory, encoding: 'utf8', timeout: 10_000,
    });
  }

  const valid = check();
  assert.equal(valid.status, 0, valid.stderr || valid.stdout);
  assert.deepEqual(JSON.parse(valid.stdout), []);

  for (const [file, convention] of cases) {
    const path = join(directory, file);
    await rm(path);
    const result = check();
    assert.equal(result.status, 1, `${file}: ${result.stderr || result.stdout}`);
    const diagnostics = JSON.parse(result.stdout);
    assert.ok(diagnostics.some(item => item.conventionName === convention), result.stdout);
    await writeFile(path, contents(file));
  }
});
