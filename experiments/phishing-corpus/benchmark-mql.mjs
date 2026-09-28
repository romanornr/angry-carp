/**
 * Measures original Sublime rules through Angry Carp's real offline analyzer.
 * Reuses prepared inputs and provenance hashing from the domain-lookalike experiment.
 * Policy, extraction availability, and MQL outcomes remain separate measurements.
 * See BENCHMARK-MQL.md. No message values enter the persisted report.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as v from 'valibot';
import { analyzeEmail } from '../../core/src/email-analysis/analyze-email.ts';
import { loadBrandDirectory } from '../../core/src/node/load-brand-directory.ts';
import { createMqlEvaluator } from '../../core/src/node/evaluate-mql.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pins = JSON.parse(readFileSync(new URL('./benchmark-inputs.json', import.meta.url), 'utf8'));
const defaultInput = resolve(root, 'experiments/domain-lookalikes/generated/corpora/messages.jsonl');
const network = { dns: false, rdap: false, ipRdap: false };
const profiles = ['source_context', 'all_inbound_assumption'];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fileHash = path => sha256(readFileSync(path));
const unique = values => [...new Set(values)].sort((left, right) => left.localeCompare(right));
const increment = (counts, key) => { counts[key] = (counts[key] ?? 0) + 1; };
const sampleSchema = v.strictObject({ corpus: v.picklist(pins.corpora.map(corpus => corpus.id)),
  sha256: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
  base64: v.pipe(v.string(), v.regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)) });

function sourceHash(folder) {
  return sha256(JSON.stringify(readdirSync(resolve(root, folder), { recursive: true }).filter(name => /\.(ts|go|mod|sum|g4|mjs|json)$/.test(name))
    .sort((left, right) => left.localeCompare(right)).map(name => [name, fileHash(resolve(root, folder, name))])));
}

function implementationHashes(binary) {
  return { binary: fileHash(binary), analyzer: sourceHash('core/src'), engine: sourceHash('mql'),
    runner: fileHash(fileURLToPath(import.meta.url)), pins: fileHash(new URL('./benchmark-inputs.json', import.meta.url)),
    npmLock: fileHash(resolve(root, 'package-lock.json')), goSum: fileHash(resolve(root, 'mql/go.sum')),
    brands: fileHash(resolve(root, 'core/reference-data/2fa-directory/v3.json')),
    preparation: fileHash(resolve(root, 'experiments/domain-lookalikes/prepare-mail-corpus.py')) };
}

function policy(result) {
  return { concerns: unique(result.findings.filter(finding => finding.kind === 'concern').map(finding => finding.code)),
    observations: unique(result.findings.filter(finding => finding.kind !== 'concern').map(finding => finding.code)),
    coverage: result.coverage, routing: result.routing };
}

function availability(message) {
  const fields = [];
  const record = (path, field) => {
    if (field.state === 'unavailable') fields.push({ field: path, state: field.state, reason: field.reason });
    else fields.push({ field: path, state: field.state, evidence_ids: field.evidence_ids });
  };

  for (const [path, field] of Object.entries(message.fields)) record(path, field);

  const links = message.fields['body.links'];

  if (links.state === 'present') {
    for (const link of links.value) {
      for (const [path, field] of Object.entries(link.fields)) record(`body.links[].${path}@${link.evidence_id}`, field);
    }
  }

  return fields;
}

function importPack({ binary, directory, revision, name }) {
  const report = JSON.parse(execFileSync(binary, ['import', '--rules', directory, '--revision', revision], { maxBuffer: 8 * 1024 * 1024 }));
  assert.equal(report.unsupported.length, 0, `${name}: unsupported rules; inspect import diagnostics separately`);
  assert.ok(report.supported.length > 0, `${name}: empty pack`);

  for (const entry of report.supported) assert.equal(fileHash(resolve(directory, entry.rule.path)), entry.yaml_sha256);

  if (name === 'baseline') {
    assert.deepEqual(report.supported.map(entry => ({ id: entry.rule.id, path: entry.rule.path, sha256: entry.yaml_sha256 })), pins.rules,
      'Baseline differs from pinned original rules');
  }

  return { name, directory, revision, ...report };
}

// Counts are over messages, including failures. A union match counts once even if several rules match.
export function summarize(rows, packs) {
  const groups = [];

  for (const profile of profiles) {
    for (const pack of packs) {
      for (const corpus of unique(rows.map(row => row.corpus))) {
        const samples = rows.filter(row => row.corpus === corpus);
        const group = { profile, pack: pack.name, corpus, input: samples.length, uniqueMessages: new Set(samples.map(row => row.sha256)).size,
          analyzed: 0, inputFailures: {}, engineFailures: {}, concerns: 0, routing: {}, coverage: {}, materialGaps: 0,
          union: { matched: 0, fullyEvaluable: 0, matchedAndFullyEvaluable: 0, incomplete: 0, evaluation_error: 0, null: 0 },
          matchesWithoutConcerns: 0, unmatchedWithoutConcerns: {}, rules: Object.create(null) };

        for (const { rule } of pack.supported) group.rules[rule.id] = { match: 0, no_match: 0, null: 0, incomplete: 0, evaluation_error: 0,
          evaluable: 0, missing: {}, errors: {} };

        for (const row of samples) {
          if (row.kind === 'input_failure') {
            increment(group.inputFailures, row.reason);
            increment(group.unmatchedWithoutConcerns, 'input_failure');
            continue;
          }
          group.analyzed++;
          if (row.policy.concerns.length) group.concerns++;
          increment(group.routing, row.policy.routing.kind === 'assessment_required' ? row.policy.routing.reason : row.policy.routing.kind);
          if (row.policy.routing.kind === 'assessment_required' && row.policy.routing.gaps.length) group.materialGaps++;

          for (const reason of unique(row.policy.coverage.map(gap => gap.reason))) increment(group.coverage, reason);

          const evaluation = row.evaluations.find(item => item.profile === profile && item.pack === pack.name);
          assert.ok(evaluation, 'Missing sample evaluation');

          if (evaluation.kind !== 'evaluated') {
            increment(group.engineFailures, evaluation.reason);
            if (!row.policy.concerns.length) increment(group.unmatchedWithoutConcerns, 'engine_failure');
            continue;
          }

          const matches = evaluation.results.some(result => result.kind === 'match');
          const incomplete = evaluation.results.some(result => result.kind === 'incomplete');
          const errors = evaluation.results.some(result => result.kind === 'evaluation_error');
          if (matches) group.union.matched++;
          if (incomplete) group.union.incomplete++;
          if (errors) group.union.evaluation_error++;
          if (evaluation.results.some(result => result.kind === 'null')) group.union.null++;
          if (!incomplete && !errors) group.union.fullyEvaluable++;
          if (matches && !incomplete && !errors) group.union.matchedAndFullyEvaluable++;
          if (matches && !row.policy.concerns.length) group.matchesWithoutConcerns++;

          if (!matches && !row.policy.concerns.length) {
            let reason = 'fully_evaluated_without_match';
            if (errors) reason = 'evaluation_error';
            if (incomplete) reason = 'incomplete';
            increment(group.unmatchedWithoutConcerns, reason);
          }

          for (const result of evaluation.results) {
            const counts = group.rules[result.rule_id];
            counts[result.kind]++;
            if (['match', 'no_match', 'null'].includes(result.kind)) counts.evaluable++;

            if (result.kind === 'incomplete') {
              for (const missing of unique(result.details.missing.map(item => `${item.field}: ${item.reason}`))) increment(counts.missing, missing);
            }
            if (result.kind === 'evaluation_error') increment(counts.errors, result.details.reason);
          }
        }

        const failures = Object.values(group.inputFailures).reduce((sum, value) => sum + value, 0);
        const engineFailures = Object.values(group.engineFailures).reduce((sum, value) => sum + value, 0);
        assert.equal(group.analyzed + failures, group.input);
        group.engineAvailable = group.analyzed - engineFailures;

        for (const counts of Object.values(group.rules)) {
          assert.equal(counts.match + counts.no_match + counts.null + counts.incomplete + counts.evaluation_error, group.engineAvailable);
        }

        groups.push(group);
      }
    }
  }

  return groups;
}

export function comparePacks(rows, packs) {
  if (packs.length !== 2) return [];
  const comparisons = [];

  for (const profile of profiles) {
    for (const corpus of unique(rows.map(row => row.corpus))) {
      const counts = { profile, corpus, new: [], lost: [], overlap: [], newWithoutConcerns: [], incomparable: [], perRule: Object.create(null) };
      const ids = unique(packs.flatMap(pack => pack.supported.map(entry => entry.rule.id)));

      for (const id of ids) counts.perRule[id] = { new: [], lost: [], overlap: [], incomparable: [], newWithoutConcerns: [] };

      for (const row of rows.filter(item => item.corpus === corpus)) {
        const before = row.evaluations?.find(item => item.profile === profile && item.pack === 'baseline');
        const after = row.evaluations?.find(item => item.profile === profile && item.pack === 'candidate');

        if (before?.kind !== 'evaluated' || after?.kind !== 'evaluated') {
          counts.incomparable.push(row.sha256);

          for (const id of ids) counts.perRule[id].incomparable.push(row.sha256);

          continue;
        }

        const unionState = results => {
          if (results.some(result => result.kind === 'match')) return true;
          if (results.some(result => ['incomplete', 'evaluation_error'].includes(result.kind))) return null;
          return false;
        };
        const classify = (left, right, target) => {
          if (left === null || right === null) target.incomparable.push(row.sha256);
          else if (left && right) target.overlap.push(row.sha256);
          else if (left) target.lost.push(row.sha256);
          else if (right) target.new.push(row.sha256);
        };
        classify(unionState(before.results), unionState(after.results), counts);
        if (counts.new.at(-1) === row.sha256 && !row.policy.concerns.length) counts.newWithoutConcerns.push(row.sha256);

        for (const id of ids) {
          // A rule absent from a pack makes no contribution, unlike an unevaluable rule.
          classify(unionState(before.results.filter(result => result.rule_id === id)),
            unionState(after.results.filter(result => result.rule_id === id)), counts.perRule[id]);
          if (counts.perRule[id].new.at(-1) === row.sha256 && !row.policy.concerns.length) counts.perRule[id].newWithoutConcerns.push(row.sha256);
        }
      }

      comparisons.push(counts);
    }
  }

  return comparisons;
}

export async function benchmark({ input = defaultInput, binary = resolve(root, '.scratch/bin/mql-engine'), candidate, candidateRevision }) {
  input = resolve(input);
  binary = resolve(binary);
  const hashes = implementationHashes(binary);
  const inputBytes = readFileSync(input);
  const samples = inputBytes.toString('utf8').trimEnd().split('\n').map((line, index) => {
    let value;

    try { value = JSON.parse(line); }
    catch { throw new Error(`Invalid JSON at manifest row ${index + 1}`); }

    const parsed = v.safeParse(sampleSchema, value);
    assert.ok(parsed.success, `Invalid manifest row ${index + 1}`);
    const sample = parsed.output;
    assert.equal(sha256(Buffer.from(sample.base64, 'base64')), sample.sha256, `Hash mismatch at row ${index + 1}`);

    return sample;
  });
  const publishedInput = input === defaultInput;

  if (publishedInput) {
    assert.equal(sha256(inputBytes), pins.preparedSha256, 'Prepared corpus changed');

    for (const corpus of pins.corpora) {
      assert.equal(fileHash(resolve(dirname(input), corpus.archive)), corpus.sha256, `Archive hash: ${corpus.id}`);
      assert.equal(samples.filter(sample => sample.corpus === corpus.id).length, corpus.count);
    }
  }
  assert.equal(new Set(samples.map(sample => `${sample.corpus}/${sample.sha256}`)).size, samples.length, 'Duplicate sample within corpus');
  const packs = [importPack({ binary, directory: resolve(root, 'mql/testdata/upstream'), revision: pins.revision, name: 'baseline' })];

  if (candidate) {
    assert.ok(candidateRevision, 'Candidate revision is required');
    packs.push(importPack({ binary, directory: resolve(candidate), revision: candidateRevision, name: 'candidate' }));
  }

  const evaluators = packs.map(pack => createMqlEvaluator({ executable: binary, rulesDirectory: pack.directory, revision: pack.revision }));
  const directory = await loadBrandDirectory();
  const rows = [];
  const corpusPositions = new Map();
  let analyzerLimits = null;
  const originalFetch = globalThis.fetch;
  let networkAttempts = 0;
  globalThis.fetch = () => { networkAttempts++; throw new Error('Benchmark network attempt'); };

  try {
    for (const [index, sample] of samples.entries()) {
      const bytes = Buffer.from(sample.base64, 'base64');
      const base = await analyzeEmail(bytes, { directory, network, referenceDomains: [] });
      const corpusIndex = corpusPositions.get(sample.corpus) ?? 0;
      corpusPositions.set(sample.corpus, corpusIndex + 1);
      const identity = { corpus: sample.corpus, sha256: sample.sha256, index, corpusIndex };

      if (base.kind !== 'analyzed') {
        rows.push({ ...identity, kind: 'input_failure', reason: base.reason });
        continue;
      }
      if (analyzerLimits === null) analyzerLimits = base.limits;
      else assert.deepEqual(base.limits, analyzerLimits);

      const evaluations = [];

      for (const profile of profiles) {
        const direction = profile === 'all_inbound_assumption' || sample.corpus === 'phishing_2025' ? 'inbound' : 'unknown';

        for (const [packIndex, pack] of packs.entries()) {
          let fields = [];
          const evaluate = async (message, signal) => {
            fields = availability(message);

            return evaluators[packIndex](message, signal);
          };
          const result = await analyzeEmail(bytes, { directory, network, referenceDomains: [], mql: { direction, evaluate } });
          assert.equal(result.kind, 'analyzed', 'MQL changed input acceptance');
          assert.deepEqual(policy(result), policy(base), 'MQL changed analyzer policy');
          const evaluation = result.mqlEvaluation;
          assert.notEqual(evaluation.kind, 'not_requested');

          if (evaluation.kind === 'evaluated') {
            const { results, ...metadata } = evaluation.report;
            const { name, directory: _directory, revision, ...expected } = pack;
            const supported = expected.supported.map(({ rule: { source: _source, ...rule }, ...entry }) => ({ ...entry, rule }));
            assert.deepEqual(metadata, { ...expected, supported }, 'Pack changed during run');
            evaluations.push({ profile, pack: name, direction, kind: evaluation.kind, fields, results });
          } else evaluations.push({ profile, pack: pack.name, direction, ...evaluation, fields });
        }
      }

      rows.push({ ...identity, kind: 'analyzed', policy: policy(base), evaluations });
      if ((index + 1) % 250 === 0) process.stderr.write(`Analyzed ${index + 1}/${samples.length}\n`);
    }

    assert.equal(networkAttempts, 0, 'Unexpected network attempts');
  } finally { globalThis.fetch = originalFetch; }

  assert.deepEqual(implementationHashes(binary), hashes, 'Implementation changed during run');
  assert.equal(fileHash(input), sha256(inputBytes), 'Input changed during run');
  const corporaByHash = new Map();

  for (const sample of samples) {
    const corpora = corporaByHash.get(sample.sha256) ?? [];
    corpora.push(sample.corpus);
    corporaByHash.set(sample.sha256, corpora);
  }

  const metadata = { node: process.version, icu: process.versions.icu,
    goBinary: execFileSync('go', ['version', '-m', binary], { encoding: 'utf8', env: { ...process.env, GOTELEMETRY: 'off' } }).replace(binary, '<binary>'),
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    hashes: { input: sha256(inputBytes), ...hashes },
    dataset: publishedInput ? { kind: 'verified_published_development', corpora: pins.corpora } : { kind: 'caller_supplied', labels: 'unverified caller assignments' },
    exactDuplicates: { uniqueMessages: corporaByHash.size,
      sharedAcrossCorpora: [...corporaByHash].filter(([, corpora]) => corpora.length > 1).map(([sha256, corpora]) => ({ sha256, corpora })) },
    configuration: { network, referenceDomains: [], profiles, analyzerLimits, projection: 'angry-carp-mql-v1', evidenceVersion: 1,
      directionProvenance: { source_context: 'Nazario received-mail assumption; ham unknown', all_inbound_assumption: 'all inbound, unverified sensitivity assumption' },
      staticLists: [], campaignGrouping: 'not performed; development only', networkGuard: 'fetch guard, not OS sandbox' }, networkAttempts };

  return { version: 1, metadata, packs: packs.map(({ directory: _directory, ...pack }) => pack),
    summary: summarize(rows, packs), comparisons: comparePacks(rows, packs), rows };
}

export function formatSummary(report) {
  const lines = ['# Offline MQL benchmark', '', 'Counts are messages. MQL matches do not set warning levels or routing.', '',
    '| Profile | Pack | Corpus | Inputs | MQL union | Fully evaluable | Concerns | Coverage-only review | Concern review | No review |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'];

  for (const group of report.summary) {
    lines.push(`| ${group.profile} | ${group.pack} | ${group.corpus} | ${group.input} | ${group.union.matched} | ${group.union.fullyEvaluable} | ${group.concerns} | ${group.routing.incomplete_checks ?? 0} | ${group.routing.concerns_detected ?? 0} | ${group.routing.no_concerns_detected ?? 0} |`);
  }

  lines.push('', '## Per-rule outcomes', '', '| Profile | Pack | Corpus | Rule | Match | No match | Null | Incomplete | Error | Evaluable / input |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |');

  for (const group of report.summary) {
    for (const [id, counts] of Object.entries(group.rules)) lines.push(`| ${group.profile} | ${group.pack} | ${group.corpus} | ${id} | ${counts.match} | ${counts.no_match} | ${counts.null} | ${counts.incomplete} | ${counts.evaluation_error} | ${counts.evaluable} / ${group.input} |`);
  }

  lines.push('', 'All input and engine failures, missing-field reasons, coverage codes, and optional candidate deltas are retained in report.json.',
    'Historical ham and previously examined phishing are development evidence. No unseen-test or modern-inbox accuracy claim is made.', '');

  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { input: { type: 'string' }, binary: { type: 'string' }, output: { type: 'string' },
    candidate: { type: 'string' }, 'candidate-revision': { type: 'string' } } });
  const output = resolve(values.output ?? `.scratch/benchmark/mql-offline/${new Date().toISOString().replaceAll(':', '-')}`);
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(output);
  const report = await benchmark({ input: values.input, binary: values.binary, candidate: values.candidate, candidateRevision: values['candidate-revision'] });
  writeFileSync(resolve(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  writeFileSync(resolve(output, 'summary.md'), formatSummary(report), { flag: 'wx', mode: 0o600 });
  process.stdout.write(`Saved ${report.rows.length} samples to ${output}\n`);
}
