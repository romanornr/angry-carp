import assert from 'node:assert/strict';
import * as v from 'valibot';
import { before, after, test } from 'node:test';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseMessage } from '../email-analysis/parse-message.ts';
import { observeMessage } from '../email-analysis/observations.ts';
import { projectMqlEvidence } from '../mql/evidence.ts';
import { createMqlEvaluator } from './evaluate-mql.ts';
import { fixtureManifestSchema } from './rule-pack/description.ts';
import { loadBrandDirectory } from './load-brand-directory.ts';
import { analyzeEmail } from '../email-analysis/analyze-email.ts';
import { assessmentPacket, formatAnalysis } from '../email-analysis/analysis-output.ts';

const run = promisify(execFile);
const folder = await mkdtemp(join(tmpdir(), 'angry-carp-rule-engine-'));
const binary = join(folder, 'mql-engine');
const upstream = await fixtureRules('upstream');
const directory = await loadBrandDirectory();
const network = { dns: false, rdap: false, ipRdap: false };
const bytes = Buffer.from('From: Person <a@example.com>\r\nContent-Type: text/html\r\n\r\n' +
  '<a href="https://example.com/redirect/redirect/?private-token=secret">private text</a>');

async function fixtureRules(folder: string) {
  const rulesDirectory = fileURLToPath(new URL(`../../../mql/testdata/${folder}`, import.meta.url));
  const entries = v.parse(fixtureManifestSchema, JSON.parse(await readFile(join(rulesDirectory, 'rules.json'), 'utf8')));
  const revision = entries[0].commit;
  assert.ok(entries.every(entry => entry.commit === revision), `Expected a single revision in ${rulesDirectory}`);

  return { rulesDirectory, revision };
}

before(async () => {
  await run('go', ['build', '-o', binary, './cmd/mql-engine'], {
    cwd: fileURLToPath(new URL('../../../mql', import.meta.url)), timeout: 120_000,
    env: { ...process.env, GOCACHE: join(tmpdir(), 'angry-carp-go-cache'), GOTELEMETRY: 'off' },
  });
});
after(() => rm(folder, { recursive: true, force: true }));

test('shared analyzer evaluates unchanged rules with the real binary and preserves routing and privacy', async () => {
  const evaluate = createMqlEvaluator({ executable: binary, ...upstream });
  const baseline = await analyzeEmail(bytes, { directory, network });
  const result = await analyzeEmail(bytes, { directory, network, mql: { evaluate, direction: 'inbound' } });
  if (baseline.kind !== 'analyzed' || result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.routing, baseline.routing);
  assert.deepEqual(result.findings, baseline.findings);
  assert.equal(result.mqlEvaluation.kind, 'evaluated');
  if (result.mqlEvaluation.kind !== 'evaluated') assert.fail(JSON.stringify(result.mqlEvaluation));
  const report = result.mqlEvaluation.report;
  assert.deepEqual(report.results.map(({ kind }) => kind).sort(), ['match', 'no_match', 'no_match', 'no_match', 'no_match', 'no_match']);
  const match = report.results.find(({ kind }) => kind === 'match');
  assert.equal(match?.rule_id, '98e31dcf-f42c-5968-a6c7-0f664bb1217c');
  if (match?.kind !== 'match') assert.fail('Expected redirect match');
  assert.deepEqual(match.details.witnesses[0].evidence_ids, ['message/p0/html0']);
  const packet = JSON.stringify(assessmentPacket(result));
  assert.doesNotMatch(packet, /private-token|private text|redirect\/redirect|source_offset|98e31dcf/);
  assert.match(packet, /"match":1/);
  assert.match(formatAnalysis(result), /Imported rules: 1 matched, 5 did not match/);
  assert.match(formatAnalysis(result), /do not change warnings/);

  const unknown = await analyzeEmail(bytes, { directory, network, mql: { evaluate, direction: 'unknown' } });
  if (unknown.kind !== 'analyzed' || unknown.mqlEvaluation.kind !== 'evaluated') assert.fail('Expected rule results');
  assert.deepEqual(unknown.mqlEvaluation.report.results.map(({ kind }) => kind), Array(6).fill('incomplete'));
  const outbound = await analyzeEmail(bytes, { directory, network, mql: { evaluate, direction: 'outbound' } });
  if (outbound.kind !== 'analyzed' || outbound.mqlEvaluation.kind !== 'evaluated') assert.fail('Expected rule results');
  assert.deepEqual(outbound.mqlEvaluation.report.results.map(({ kind }) => kind), Array(6).fill('no_match'));
});

test('missing engines, invalid reports and cancellation remain explicit failures', async () => {
  const invalid = join(folder, 'invalid');
  await writeFile(invalid, '#!/bin/sh\ncat >/dev/null\necho invalid\n', { mode: 0o700 });

  for (const [executable, reason] of [[join(folder, 'missing'), 'process_failure'], [invalid, 'invalid_report']]) {
    const evaluate = createMqlEvaluator({ executable, ...upstream });
    const result = await analyzeEmail(bytes, { directory, network, mql: { evaluate, direction: 'inbound' } });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.deepEqual(result.mqlEvaluation, { kind: 'unavailable', reason });
    assert.match(formatAnalysis(result), /Requested rule evaluation failed/);
  }

  const executable = join(folder, 'waiting');
  await writeFile(executable, '#!/bin/sh\nexec sleep 60\n', { mode: 0o700 });
  const controller = new AbortController();
  const evaluate = createMqlEvaluator({ executable, ...upstream });
  const timer = setTimeout(() => controller.abort(), 100);

  try {
    const result = await analyzeEmail(bytes, { directory, network, signal: controller.signal, mql: { evaluate, direction: 'inbound' } });
    if (result.kind !== 'analyzed') assert.fail('Expected completed extraction');
    assert.deepEqual(result.mqlEvaluation, { kind: 'unavailable', reason: 'cancelled' });
  } finally { clearTimeout(timer); }
});

test('unchanged WordPress rule agrees with upstream on complete synthetic EML fixtures', async () => {
  const rules = await fixtureRules('wordpress');
  const fixtures = v.parse(v.array(v.strictObject({ name: v.string(), eml: v.string(), expected: v.nullable(v.boolean()) })),
    JSON.parse(await readFile(join(rules.rulesDirectory, 'message-reference.json'), 'utf8')));
  const evaluate = createMqlEvaluator({ executable: binary, ...rules });

  for (const fixture of fixtures) {
    const result = await analyzeEmail(Buffer.from(fixture.eml), { directory, network, mql: { evaluate, direction: 'inbound' } });
    if (result.kind !== 'analyzed' || result.mqlEvaluation.kind !== 'evaluated') assert.fail(`${fixture.name}: evaluation unavailable`);
    const report = result.mqlEvaluation.report;
    assert.equal(report.unsupported.length, 0, fixture.name);
    assert.equal(report.results.length, 1, fixture.name);
    const outcome = report.results[0];
    assert.equal(outcome.kind, fixture.expected === null ? 'null' : fixture.expected ? 'match' : 'no_match', `${fixture.name}: ${JSON.stringify(outcome)}`);

    if (outcome.kind === 'match') {
      assert.equal(outcome.rule_id, 'd1b86351-5bbd-5c76-9dd4-c4f49602664a');
      assert.deepEqual(outcome.details.witnesses.map(witness => witness.evidence_ids), [['message/p0/html0']], fixture.name);
      assert.ok(outcome.details.inputs.some(input => input.field === 'recipients.to[0].email.email' && input.evidence_ids.includes('message/p0/header1')), fixture.name);
    }
  }
});

test('rules unlocked by the first field batch agree with upstream verdicts end to end', async () => {
  const rules = await fixtureRules('fields/rules');
  const fixtures = v.parse(v.array(v.strictObject({ rule: v.string(), name: v.string(), eml: v.string(), expected: v.boolean() })),
    JSON.parse(await readFile(join(rules.rulesDirectory, 'message-reference.json'), 'utf8')));
  const evaluate = createMqlEvaluator({ executable: binary, ...rules });

  for (const fixture of fixtures) {
    const result = await analyzeEmail(Buffer.from(fixture.eml), { directory, network, mql: { evaluate, direction: 'inbound' } });
    if (result.kind !== 'analyzed' || result.mqlEvaluation.kind !== 'evaluated') assert.fail(`${fixture.rule} ${fixture.name}: evaluation unavailable`);
    const report = result.mqlEvaluation.report;
    assert.equal(report.unsupported.length, 0, 'every unlocked rule imports');
    const id = report.supported.find(({ rule }) => rule.path === `${fixture.rule}.yml`)?.rule.id;
    const outcome = report.results.find(({ rule_id }) => rule_id === id);
    assert.equal(outcome?.kind, fixture.expected ? 'match' : 'no_match', `${fixture.rule} ${fixture.name}: ${JSON.stringify(outcome)}`);
  }
});

test('large accepted rule packs do not repeat source text in evaluation reports', async () => {
  const rulesDirectory = join(folder, 'large-pack');
  await mkdir(rulesDirectory);
  const source = 'false' + ' '.repeat(16 * 1024 - 5);

  for (let index = 0; index < 2048; index++) {
    await writeFile(join(rulesDirectory, `${index}.yml`),
      `type: rule\nid: rule-${index}\nname: Rule ${index}\nsource: ${JSON.stringify(source)}\n`);
  }

  const evaluate = createMqlEvaluator({ executable: binary, rulesDirectory, revision: 'synthetic' });
  const result = await analyzeEmail(bytes, { directory, network, mql: { evaluate, direction: 'inbound' } });
  if (result.kind !== 'analyzed' || result.mqlEvaluation.kind !== 'evaluated') assert.fail(JSON.stringify(result.kind === 'analyzed' ? result.mqlEvaluation : result));
  assert.equal(result.mqlEvaluation.report.supported.length, 2048);
  assert.deepEqual(result.mqlEvaluation.report.results.map(({ kind }) => kind), Array(2048).fill('no_match'));
  assert.ok(result.mqlEvaluation.report.supported.every(({ rule }) => !('source' in rule)));
});

test('the real binary evaluates projected HTML over 16 KiB and the caller rejects oversized evidence', async () => {
  const rulesDirectory = join(folder, 'html-pack');
  await mkdir(rulesDirectory);
  await writeFile(join(rulesDirectory, 'html.yml'), `type: rule\nid: html\nname: HTML\nsource: "strings.icontains(body.html.raw, 'marker')"\n`);
  const parsed = await parseMessage(Buffer.from('Content-Type: text/html\r\n\r\n' + 'b'.repeat(32 * 1024) + 'marker'), AbortSignal.timeout(5000));
  if (parsed.kind !== 'parsed') assert.fail('Expected parsed message');
  const input = projectMqlEvidence({ message: parsed.message, observations: observeMessage(parsed.message), direction: 'inbound' });
  const evaluate = createMqlEvaluator({ executable: binary, rulesDirectory, revision: 'synthetic' });
  const result = await evaluate(input, AbortSignal.timeout(5000));
  if (result.kind !== 'evaluated') assert.fail(JSON.stringify(result));
  assert.deepEqual(result.report.results.map(({ kind }) => kind), ['match']);
  input.fields['body.html.raw'] = { state: 'present', value: 'b'.repeat(1024 * 1024), evidence_ids: ['message/p0'] };
  assert.deepEqual(await evaluate(input, AbortSignal.timeout(5000)), { kind: 'unavailable', reason: 'input_limit' });
});
