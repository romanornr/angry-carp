import assert from 'node:assert/strict';
import test from 'node:test';
import { composeRulePort, parseExtraQuestions, readDiff } from './rule-port.ts';

test('composes the upstream rule, files and diff into state, with standard and extra questions', () => {
	const request = composeRulePort({
		rule: 'source: type.inbound',
		files: [{ path: 'mql/example.go', content: 'package mql' }],
		diff: 'diff --git a/x b/x',
		extra: parseExtraQuestions('{"first_recipient": "Is only the first recipient compared?"}'),
	});

	assert.equal(request.pack, 'rule-port/1');
	assert.equal(request.state.upstream_rule, 'source: type.inbound');
	assert.deepEqual(request.state.files, [{ path: 'mql/example.go', content: 'package mql' }]);
	assert.equal(request.state.diff, 'diff --git a/x b/x');
	assert.ok('exclusion_scope' in request.questions);
	assert.match(String(request.questions.first_recipient?.instructions), /^Is only the first recipient compared\?/);
	assert.deepEqual(Object.keys(request.questions.first_recipient?.criteria ?? {}), ['holds', 'violated', 'not_shown']);
});

test('rejects extra questions that are malformed or replace a standard obligation', () => {
	assert.throws(() => parseExtraQuestions('["a"]'), /JSON object/);
	assert.throws(() => parseExtraQuestions('{"Bad-Name": "x"}'), /lower snake case/);
	assert.throws(() => parseExtraQuestions('{"exclusion_scope": "x"}'), /replace a standard obligation/);
	assert.throws(() => parseExtraQuestions('{"blank": " "}'), /non-empty instructions/);
});

test('refuses a diff range that git would read as an option', () => {
	assert.throws(() => readDiff('--output=/tmp/x'), /must not start with "-"/);
});
