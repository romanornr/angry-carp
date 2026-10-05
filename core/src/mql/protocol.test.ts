import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMqlReport, summarizeMql } from './protocol.ts';
import { projectMqlEvidence } from './evidence.ts';
import { parseMessage } from '../email-analysis/parse-message.ts';
import { observeMessage } from '../email-analysis/observations.ts';

test('report parsing rejects identity mismatches and invented evidence; summaries omit source and diagnostics', async () => {
  const parsed = await parseMessage(Buffer.from('Subject: message\r\n\r\nHello'), AbortSignal.timeout(5000));
  if (parsed.kind !== 'parsed') assert.fail('Expected parsed message');
  const input = projectMqlEvidence({ message: parsed.message, observations: observeMessage(parsed.message), direction: 'inbound' });
  const report = { engine_version: 'mql-subset-3', exclusion_policy: 'individual_rules_only; global simulation exclusions are not applied',
    supported: [{ rule: { id: 'rule1', name: 'private name', revision: 'local', path: 'private.yml' },
      yaml_sha256: '0'.repeat(64), requirements: { fields: ['type.inbound'], functions: [] } }], unsupported: [],
    results: [{ rule_id: 'rule1', revision: 'local', kind: 'match', details: { inputs: [{ field: 'type.inbound', evidence_ids: ['operator/direction'] }], witnesses: [], witnesses_complete: true } }] };
  assert.deepEqual(summarizeMql(parseMqlReport(report, input, 'local')), { kind: 'evaluated', projection: 'angry-carp-mql-v1',
    policy: 'not_used_for_warning_or_routing', supported: 1, unsupported: 0, counts: { match: 1, no_match: 0, null: 0, incomplete: 0, evaluation_error: 0 } });
  const badCases = [null, { ...report, engine_version: 'mql-subset-2' }, { ...report, engine_version: 'unknown' }, { ...report, results: [] },
    { ...report, results: [...report.results, ...report.results] },
    { ...report, results: [{ ...report.results[0], revision: 'different' }] },
    { ...report, results: [{ ...report.results[0], details: { inputs: [{ field: 'type.inbound', evidence_ids: ['invented'] }], witnesses: [], witnesses_complete: true } }] },
    { ...report, results: [{ ...report.results[0], details: { inputs: [{ field: 'sender.display_name', evidence_ids: ['operator/direction'] }], witnesses: [], witnesses_complete: true } }] },
    { ...report, results: [{ ...report.results[0], details: { inputs: [{ field: 'invented.field', evidence_ids: ['operator/direction'] }], witnesses: [], witnesses_complete: true } }] },
    { ...report, results: [{ ...report.results[0], details: { inputs: [{ field: 'type.inbound', evidence_ids: ['operator/direction'] }], witnesses: [] } }] },
    { ...report, results: [{ ...report.results[0], details: { ...report.results[0].details, witness_failure: 'cost_limit' } }] },
    { ...report, results: [{ ...report.results[0], details: { ...report.results[0].details, witnesses_complete: false } }] },
    { ...report, results: [{ ...report.results[0], details: { ...report.results[0].details, witnesses_complete: false, witness_failure: 'guess' } }] },
    { ...report, results: [{ rule_id: 'rule1', revision: 'local', kind: 'evaluation_error', details: { reason: 'pattern exceeds 1024 bytes' } }] }];

  for (const invalid of badCases) assert.deepEqual(parseMqlReport(invalid, input, 'local'), { kind: 'unavailable', reason: 'invalid_report' });

  const unexplained = { ...report, results: [{ ...report.results[0], details: { ...report.results[0].details, witnesses_complete: false, witness_failure: 'cost_limit' } }] };
  assert.equal(parseMqlReport(unexplained, input, 'local').kind, 'evaluated');
  const exhaustedMatch = { ...report, results: [{ ...report.results[0], details: { ...report.results[0].details, witnesses_complete: false, witness_failure: 'message_cost_limit' } }] };
  assert.equal(parseMqlReport(exhaustedMatch, input, 'local').kind, 'evaluated');
  const exhaustedDecision = { ...report, results: [{ rule_id: 'rule1', revision: 'local', kind: 'evaluation_error', details: { reason: 'message_cost_limit' } }] };
  assert.equal(parseMqlReport(exhaustedDecision, input, 'local').kind, 'evaluated');
  const stopped = { ...report, results: [{ rule_id: 'rule1', revision: 'local', kind: 'evaluation_error', details: { reason: 'input_limit' } }] };
  assert.equal(parseMqlReport(stopped, input, 'local').kind, 'evaluated');
});
