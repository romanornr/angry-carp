import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const executable = fileURLToPath(new URL('node_modules/oxlint/bin/oxlint', root));
const config = fileURLToPath(new URL('.oxlintrc.json', root));

test('spacing lint rejects missing structural boundaries and fixes only blank lines', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'angry-carp-style-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cases = [
    ['comment before else if', 'export function classify(value: number) {\n  if (value === 0) return 0;\n  // Explain the next branch.\n  // Keep this explanation together.\n  else if (value === 1) return 1;\n\n  return 2;\n}'],
    ['comment before declaration', 'export const first = 1;\n// Explain the next declaration.\nexport const second = 2;'],
    ['block comment before declaration', 'export const first = 1;\n/* Explain the next declaration. */\nexport const second = 2;'],
    ['functions', 'export function first() { return 1; }\nexport function second() { return 2; }'],
    ['default function', 'export const value = 1;\nexport default function second() { return value; }'],
    ['multiline type', 'export type Name = string;\nexport type Entry = {\n  name: Name;\n};\nexport type Entries = Entry[];'],
    ['setup and loop', 'export function sum(values: number[]) {\n  let total = 0;\n  // Accumulate values.\n  for (const value of values) total += value;\n\n  return total;\n}'],
    ['loop and next operation', 'export function consume(values: number[]) {\n  for (const value of values) console.log(value);\n  console.log("done");\n}'],
    ['setup and try', 'export function parse(value: string) {\n  const trimmed = value.trim();\n  try { return JSON.parse(trimmed); } catch { return null; }\n}'],
    ['processing and return', 'export function result() {\n  console.log("done");\n  return 1;\n}'],
    ['multiline conditional and new setup', 'export function prepare(value: string) {\n  if (value) {\n    console.log(value);\n  }\n  const result = value.trim();\n\n  return result;\n}'],
    ['excess blank lines', 'export function first() { return 1; }\n\n\nexport function second() { return 2; }'],
  ];

  for (const [name, source] of cases) {
    const path = join(directory, 'fixture.ts');
    await writeFile(path, `${source}\n`);
    const check = spawnSync(executable, ['--config', config, '--format', 'json', path], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(check.status, 1, `${name}: ${check.stderr || check.stdout}`);
    const diagnostics = JSON.parse(check.stdout).diagnostics;
    assert.ok(diagnostics.some(({ code }) => code.startsWith('@stylistic(')), name);
    assert.ok(diagnostics.every(({ code }) => code.startsWith('@stylistic(')), check.stdout);

    const fix = spawnSync(executable, ['--config', config, '--fix', path], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(fix.status, 0, `${name}: ${fix.stderr || fix.stdout}`);

    // Two rules can insert at the same boundary; Oxlint needs another pass to remove the extra blank.
    const normalize = spawnSync(executable, ['--config', config, '--fix', path], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(normalize.status, 0, `${name}: ${normalize.stderr || normalize.stdout}`);
    const fixed = await readFile(path, 'utf8');
    assert.deepEqual(fixed.split('\n').filter(line => line.trim()), source.split('\n').filter(line => line.trim()), name);
    if (name === 'setup and loop') assert.match(fixed, /let total = 0;\n\n  \/\/ Accumulate values\.\n  for/);
    if (name === 'comment before else if') assert.match(fixed, /return 0;\n\n  \/\/ Explain the next branch\.\n  \/\/ Keep this explanation together\.\n  else if/);

    const repeated = spawnSync(executable, ['--config', config, '--fix', path], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(repeated.status, 0, repeated.stderr || repeated.stdout);
    assert.equal(await readFile(path, 'utf8'), fixed, 'Repeated fixes must not add more spacing');

    const finalCheck = spawnSync(executable, ['--config', config, '--format', 'json', path], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(finalCheck.status, 0, `${name}: ${finalCheck.stderr || finalCheck.stdout}`);
    assert.deepEqual(JSON.parse(finalCheck.stdout).diagnostics, []);
  }
});

test('spacing lint leaves long cohesive expressions, guards, and related declarations unchanged', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'angry-carp-style-long-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'fixture.ts');
  const longText = 'a deliberately long value that must never force wrapping '.repeat(12);
  const source = `// File comment stays at the top.
export type Input = { name: string; value: string };
export type Output = { label: string; result: string };
export const data = { name: '${longText}', value: '${longText}' };
export const mapped = [data].map(({ name, value }) => ({ label: name, result: value }));
export const render = (input: Input): Output => ({ label: input.name, result: input.value });
export const literal = \`first


last\`;

export function inspect(value: string) {
  // Opening comments need no leading blank line.
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed === 'skip') return '';
  const normalized = trimmed.toLowerCase();
  const suffix = '!'; // A trailing comment stays with its statement.

  return normalized + suffix;
}

export function optional(value: string) {
  if (value) {
    console.log(value);
  }
  console.log('same operation');
}
`;
  await writeFile(path, source);
  const check = spawnSync(executable, ['--config', config, '--format', 'json', path], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(check.status, 0, check.stderr || check.stdout);
  assert.deepEqual(JSON.parse(check.stdout).diagnostics, []);
  const fix = spawnSync(executable, ['--config', config, '--fix', path], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(fix.status, 0, fix.stderr || fix.stdout);
  assert.equal(await readFile(path, 'utf8'), source, 'No reflow or changes to template-literal content');
});

test('lookup fetch restriction rejects new transport paths and permits only transport and tests', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'angry-carp-fetch-lint-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { mkdir } = await import('node:fs/promises');
  const configuration = JSON.parse(await readFile(config, 'utf8'));
  configuration.options.typeAware = false;
  configuration.jsPlugins = [fileURLToPath(import.meta.resolve('@stylistic/eslint-plugin'))];
  const fixtureConfig = join(directory, '.oxlintrc.json');
  await writeFile(fixtureConfig, JSON.stringify(configuration));
  await mkdir(join(directory, 'core/src/lookups'), { recursive: true });
  const source = "export const request = () => fetch('https://example.com/');\nexport const qualified = () => globalThis.fetch('https://example.com/');\n";

  for (const [path, status] of [['core/src/lookups/bypass.ts', 1], ['core/src/lookups/request-json.ts', 0], ['core/src/lookups/bypass.test.ts', 0]]) {
    await writeFile(join(directory, path), source);
    const checked = spawnSync(executable, ['--config', fixtureConfig, '--format', 'json', path], {
      cwd: directory, encoding: 'utf8', timeout: 10_000,
    });
    assert.equal(checked.status, status, checked.stdout + checked.stderr);
    assert.doesNotMatch(checked.stdout, /^Failed/, checked.stdout + checked.stderr);
    const diagnostics = JSON.parse(checked.stdout).diagnostics;
    if (status === 1) assert.equal(diagnostics.filter(({ code }) => code === 'eslint(no-restricted-globals)').length, 2);
    else assert.deepEqual(diagnostics, []);
  }
});
