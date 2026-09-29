import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChoiceResponse } from '@typesafe-ai/sdk';
import { composeRulePort, flagAnswers, obligation, obligationCriteria, parseExtraQuestions, readRulePort, type RulePortRequest } from './rule-port.ts';

function answer(choice: keyof typeof obligationCriteria, confidence: number): ChoiceResponse<typeof obligationCriteria> {
	const probabilities = { holds: 0, violated: 0, not_shown: 0 };
	probabilities[choice] = confidence;

	return { type: 'choice', choice, confidence, probabilities };
}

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
	assert.match(request.questions.first_recipient?.instructions ?? '', /^Is only the first recipient compared\? Judge only/);
	assert.deepEqual(Object.keys(request.questions.first_recipient?.criteria ?? {}), ['holds', 'violated', 'not_shown']);
});

test('rejects extra questions that are malformed or replace a standard obligation', () => {
	assert.throws(() => parseExtraQuestions('["a"]'), /JSON object/);
	assert.throws(() => parseExtraQuestions('{"Bad-Name": "x"}'), /lower snake case/);
	assert.throws(() => parseExtraQuestions('{"exclusion_scope": "x"}'), /replace a standard obligation/);
	assert.throws(() => parseExtraQuestions('{"blank": " "}'), /non-empty instructions/);
});

test('refuses a diff range that git would read as an option', () => {
	assert.throws(() => readRulePort({ rule: 'package.json', files: [], diff: '--output=/tmp/x' }), /must not start with "-"/);
});

test('flags answers other than holds and holds below the confidence threshold', () => {
	const request: RulePortRequest = { pack: 'test/1', state: {}, questions: { kept: obligation('Is it kept?'), broken: obligation('Is it broken?'), unsure: obligation('Is it unsure?') } };
	const flags = flagAnswers(request, { model: 'jev', usage: { input_tokens: 1, output_tokens: 1 }, answers: { kept: answer('holds', 0.95), broken: answer('violated', 0.9), unsure: answer('holds', 0.6) } });

	assert.deepEqual(flags.map(flag => [flag.name, flag.answer]), [['broken', 'violated'], ['unsure', 'holds']]);
	assert.equal(flags[0]?.instructions, 'Is it broken?');
	assert.throws(() => flagAnswers(request, { model: 'jev', usage: { input_tokens: 1, output_tokens: 1 }, answers: { kept: answer('holds', 0.95) } }), /no answer for broken/);
});
