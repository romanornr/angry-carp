import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinAndCompare, formatComparison } from './compare-packs-across-runs.mjs';

const hash = 'a'.repeat(64);
const rule = { id: 'rule-one', name: 'Rule one' };

function report(kind, supported = true) {
  return {
    metadata: { revision: '1234567890abcdef' },
    packs: [{ name: 'candidate', supported: supported ? [{ rule }] : [] }],
    rows: [{ corpus: 'synthetic', sha256: hash, policy: { concerns: [] }, evaluations: [{
      profile: 'source_context', pack: 'candidate', kind: 'evaluated',
      fields: [{ field: 'body.links', state: 'present' }],
      results: supported ? [{ rule_id: rule.id, kind }] : [],
    }] }],
    summary: [{ profile: 'source_context', pack: 'candidate', corpus: 'synthetic',
      rules: supported ? { [rule.id]: { match: kind === 'match' ? 1 : 0 } } : {} }],
  };
}

test('incomplete before and match after is incomparable, not new', () => {
  const result = joinAndCompare(report('incomplete'), report('match'));
  assert.equal(result.comparisons.length, 1);
  const comparison = result.comparisons[0];
  assert.deepEqual(comparison.new, []);
  assert.deepEqual(comparison.incomparable, [hash]);
  assert.deepEqual(comparison.perRule[rule.id].new, []);
  assert.deepEqual(comparison.perRule[rule.id].incomparable, [hash]);
});

test('a rule absent before is new after and displays not in pack', () => {
  const before = report('no_match', false);
  const after = report('match');
  const result = joinAndCompare(before, after);
  assert.deepEqual(result.comparisons[0].perRule[rule.id].new, [hash]);
  assert.deepEqual(result.comparisons[0].perRule[rule.id].incomparable, []);
  const markdown = formatComparison(result);
  assert.match(markdown, /\| synthetic \| rule-one \| Rule one \| not in pack \| 1 \|/);
  assert.match(markdown, /aaaaaaaaaaaa/);
  assert.ok(!markdown.includes(hash));
  assert.equal(after.rows[0].evaluations[0].pack, 'candidate');
});

test('a missing selected pack throws and names the input file', () => {
  const before = report('no_match');
  before.packs = [];
  assert.throws(() => joinAndCompare(before, report('match'), { beforeFile: 'before.json' }),
    /before\.json: expected exactly one pack named candidate/);
  assert.throws(() => joinAndCompare(report('no_match'), before, { afterFile: 'after.json' }),
    /after\.json: expected exactly one pack named candidate/);
});
