import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { benchmark, formatSummary } from './benchmark-mql.mjs';

const folder = mkdtempSync(join(tmpdir(), 'angry-carp-mql-benchmark-'));
const binary = join(folder, 'mql-engine');
const input = join(folder, 'messages.jsonl');
const revision = '1f95e6d8e2f3153707b451812502741acbb4fe9b';
const redirectId = '98e31dcf-f42c-5968-a6c7-0f664bb1217c';
const rippleId = '68b39736-70e0-5bf7-8a0a-3e2206552251';
const sources = [
  'From: Ripple <a@example.com>\r\nContent-Type: text/html\r\n\r\n<a href="https://example.com/redirect/redirect/?private-secret=1">private wording</a>',
  'From: Person <a@example.com>\r\n\r\nHello',
  'From: Person <a@example.com>\r\nContent-Type: text/html\r\n\r\n<a href="/relative">private wording</a>',
  '',
];
const samples = sources.map(source => ({ corpus: 'easy_ham', sha256: createHash('sha256').update(source).digest('hex'), base64: Buffer.from(source).toString('base64') }));
const writeSamples = (path, rows) => writeFileSync(path, rows.map(row => JSON.stringify(row)).join('\n') + '\n');

before(() => {
  execFileSync('go', ['build', '-o', binary, './mql/cmd/mql-engine'], { env: { ...process.env, GOCACHE: '/tmp/angry-carp-go-cache', GOTELEMETRY: 'off' } });
  writeSamples(input, samples);
});
after(() => rmSync(folder, { recursive: true, force: true }));

test('real analyzer and engine distinguish matches, unknown direction, incomplete links, and failed input', async () => {
  const report = await benchmark({ input, binary });
  const inbound = report.summary.find(group => group.profile === 'all_inbound_assumption');
  assert.equal(inbound.input, 4);
  assert.equal(inbound.analyzed, 3);
  assert.deepEqual(inbound.inputFailures, { input_limit: 1 });
  assert.deepEqual(inbound.union, { matched: 1, fullyEvaluable: 2, matchedAndFullyEvaluable: 1, incomplete: 1, evaluation_error: 0, null: 0 });
  assert.deepEqual(inbound.rules[redirectId], { match: 1, no_match: 1, null: 0, incomplete: 1, evaluation_error: 0, evaluable: 2,
    missing: { 'body.links: body_extraction_incomplete': 1 }, errors: {} });
  assert.equal(inbound.rules[rippleId].match, 1);
  const unknown = report.summary.find(group => group.profile === 'source_context');
  assert.equal(unknown.union.matched, 0);
  assert.equal(unknown.union.incomplete, 3);
  assert.equal(unknown.rules[redirectId].missing['type.inbound: direction_not_supplied'], 3);
  assert.deepEqual(inbound.engineFailures, {});
  assert.equal(report.metadata.networkAttempts, 0);
  assert.doesNotMatch(JSON.stringify(report), /private-secret|private wording|a@example\.com/);
  assert.match(formatSummary(report), /\| all_inbound_assumption \| baseline \| easy_ham \| 4 \| 1 \| 2 \|/);
});

test('candidate comparison counts overlapping rules once and preserves incomplete comparisons', async () => {
  const candidate = join(folder, 'candidate');
  mkdirSync(candidate);
  copyFileSync('mql/testdata/upstream/link_redirect_redirect.yml', join(candidate, 'redirect.yml'));
  const report = await benchmark({ input, binary, candidate, candidateRevision: revision });
  const delta = report.comparisons.find(item => item.profile === 'all_inbound_assumption');
  assert.deepEqual(delta.overlap, [samples[0].sha256]);
  assert.deepEqual(delta.new, []);
  assert.deepEqual(delta.lost, []);
  assert.deepEqual(delta.incomparable, [samples[2].sha256, samples[3].sha256]);
  assert.deepEqual(delta.perRule[rippleId].lost, [samples[0].sha256]);
  assert.deepEqual(delta.perRule[redirectId].overlap, [samples[0].sha256]);
});

test('hash mismatch, malformed rows, empty or unsupported packs fail instead of improving counts', async () => {
  const bad = join(folder, 'bad.jsonl');
  writeSamples(bad, [{ ...samples[0], sha256: '0'.repeat(64) }]);
  await assert.rejects(benchmark({ input: bad, binary }), /Hash mismatch at row 1/);
  writeSamples(bad, [{ corpus: 'easy_ham', base64: '' }]);
  await assert.rejects(benchmark({ input: bad, binary }), /Invalid manifest row 1/);
  const candidate = join(folder, 'empty-pack');
  mkdirSync(candidate);
  await assert.rejects(benchmark({ input, binary, candidate, candidateRevision: revision }), /no YAML rule documents found/);
  writeFileSync(join(candidate, 'unsupported.yml'), 'id: unsupported\nname: unsupported\nsource: ml.magic()\n');
  await assert.rejects(benchmark({ input, binary, candidate, candidateRevision: revision }), /unsupported rules/);
});

test('CLI writes a private report and refuses to overwrite an existing run', () => {
  const output = join(folder, 'run');
  const args = [resolve('experiments/phishing-corpus/benchmark-mql.mjs'), '--input', input, '--binary', binary, '--output', output];
  execFileSync(process.execPath, args);
  assert.equal(JSON.parse(readFileSync(join(output, 'report.json'), 'utf8')).rows.length, 4);
  assert.throws(() => execFileSync(process.execPath, args, { stdio: 'pipe' }), /EEXIST/);
});

test('all six original rules match through MIME projection; sender exclusions and null remain distinct', async () => {
  const examples = [
    ['PersonCC:', 'example.org', '', 'c656f255-8929-5c8f-a3ee-00193a1c1fb7'],
    ['RIPPLE', 'example.org', '', rippleId],
    ['Person', 'example.org', 'https://example.org/REDIRECT/redirect/', redirectId],
    ['Person', 'example.org', 'https://click.snapchat.com/', '6f363e68-ced9-5f0e-8951-4070623cd705'],
    ['Person', 'example.org', 'https://storage.googleapis.com/bucket/ab.html', 'ca9a907b-3984-5986-b6c3-58ffe8671af9'],
    ['Person', 'example.org', 'https://example.org/?ai=xd', 'a165e206-61b3-5b08-9408-2fe3c2bf0810'],
    ['RIPPLE', 'ripplejobs.co.uk', '', null],
    ['Person', 'snapchat.com', 'https://click.snapchat.com/', null],
  ];
  const data = examples.map(([name, domain, url]) => `From: "${name}" <a@${domain}>\r\nContent-Type: text/html\r\n\r\n<a href="${url}">example</a>`);

  // Empty hrefs would make link extraction incomplete, so sender-only cases use plain bodies.
  for (const [index, example] of examples.entries()) if (!example[2]) data[index] = `From: "${example[0]}" <a@${example[1]}>\r\n\r\nHello`;

  data.push('Subject: absent sender\r\n\r\nHello');
  const rows = data.map(source => ({ corpus: 'easy_ham', sha256: createHash('sha256').update(source).digest('hex'), base64: Buffer.from(source).toString('base64') }));
  rows.push({ ...rows[0], corpus: 'phishing_2025' });
  const manifest = join(folder, 'complete-examples.jsonl');
  writeSamples(manifest, rows);
  const report = await benchmark({ input: manifest, binary });

  for (const [index, example] of examples.entries()) {
    const result = report.rows[index].evaluations.find(item => item.profile === 'all_inbound_assumption');
    assert.deepEqual(result.results.filter(item => item.kind === 'match').map(item => item.rule_id), example[3] ? [example[3]] : []);
    assert.equal(result.results.filter(item => item.kind === 'no_match').length, example[3] ? 5 : 6);
  }

  const absent = report.rows[8].evaluations.find(item => item.profile === 'all_inbound_assumption');
  assert.deepEqual(absent.results.filter(item => item.kind === 'null').map(item => item.rule_id), [rippleId, 'c656f255-8929-5c8f-a3ee-00193a1c1fb7']);
  assert.deepEqual(report.metadata.exactDuplicates, { uniqueMessages: 9, sharedAcrossCorpora: [{ sha256: rows[0].sha256, corpora: ['easy_ham', 'phishing_2025'] }] });
  assert.equal(report.rows[9].corpusIndex, 0);
});

test('candidate IDs survive serialization and per-rule gains can exceed union gains', async () => {
  const candidate = join(folder, 'additional-rule');
  mkdirSync(candidate);
  const pins = JSON.parse(readFileSync('experiments/phishing-corpus/benchmark-inputs.json', 'utf8'));

  for (const rule of pins.rules) copyFileSync(join('mql/testdata/upstream', rule.path), join(candidate, rule.path));

  const original = readFileSync('mql/testdata/upstream/link_redirect_redirect.yml', 'utf8');
  writeFileSync(join(candidate, 'extra.yml'), original.replace(redirectId, '__proto__'));
  const source = 'From: Person <a@example.com>\r\n\r\nhttps://example.com/redirect/redirect/';
  const sample = { corpus: 'easy_ham', sha256: createHash('sha256').update(source).digest('hex'), base64: Buffer.from(source).toString('base64') };
  const manifest = join(folder, 'additional-message.jsonl');
  writeSamples(manifest, [sample]);
  const report = JSON.parse(JSON.stringify(await benchmark({ input: manifest, binary, candidate, candidateRevision: revision })));
  const group = report.summary.find(item => item.profile === 'all_inbound_assumption' && item.pack === 'candidate');
  assert.equal(group.rules.__proto__.match, 1);
  assert.equal(group.union.matched, 1);
  const delta = report.comparisons.find(item => item.profile === 'all_inbound_assumption');
  assert.deepEqual(delta.new, []);
  assert.deepEqual(delta.perRule.__proto__.new, [sample.sha256]);
  assert.deepEqual(delta.perRule.__proto__.newWithoutConcerns, [sample.sha256]);
});
