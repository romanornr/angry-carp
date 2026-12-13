import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { ChoiceResponse } from '@typesafe-ai/sdk';
import { jev } from './request.ts';
import {
	composeRulePort,
	flagAnswers,
	obligation,
	obligationCriteria,
	parseExtraQuestions,
	readRulePort,
	runRulePort,
	type RulePortRequest,
} from './rule-port.ts';

function answer(
	choice: keyof typeof obligationCriteria,
	confidence: number,
): ChoiceResponse<typeof obligationCriteria> {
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

	assert.equal(request.pack, 'rule-port/2');
	assert.equal(request.state.upstream_rule, 'source: type.inbound');
	assert.deepEqual(request.state.files, [{ path: 'mql/example.go', content: 'package mql' }]);
	assert.equal(request.state.diff, 'diff --git a/x b/x');
	assert.ok('exclusion_scope' in request.questions);
	assert.match(
		request.questions.first_recipient?.instructions ?? '',
		/^Is only the first recipient compared\? Judge only/,
	);
	assert.deepEqual(Object.keys(request.questions.first_recipient?.criteria ?? {}), ['holds', 'violated', 'not_shown']);
});

test('rejects extra questions that are malformed or replace a standard obligation', () => {
	assert.throws(() => parseExtraQuestions('["a"]'), /JSON object/);
	assert.throws(() => parseExtraQuestions('{"Bad-Name": "x"}'), /lower snake case/);
	assert.throws(() => parseExtraQuestions('{"exclusion_scope": "x"}'), /replace a standard obligation/);
	assert.throws(() => parseExtraQuestions('{"blank": " "}'), /non-empty instructions/);
});

test('refuses a diff range that git would read as an option', () => {
	assert.throws(
		() => readRulePort({ rule: 'package.json', files: [], diff: '--output=/tmp/x' }),
		/must not start with "-"/,
	);
});

test('flags answers other than holds, below the confidence threshold, or changed by reordering', () => {
	const request: RulePortRequest = {
		pack: 'test/2',
		state: {},
		questions: {
			kept: obligation('Is it kept?'),
			broken: obligation('Is it broken?'),
			unsure: obligation('Is it unsure?'),
			flipped: obligation('Does it flip?'),
		},
	};
	const usage = { input_tokens: 1, output_tokens: 1 };
	const first = {
		model: 'jev',
		usage,
		answers: {
			kept: answer('holds', 0.95),
			broken: answer('violated', 0.9),
			unsure: answer('holds', 0.6),
			flipped: answer('holds', 0.9),
		},
	};
	const reordered = {
		model: 'jev',
		usage,
		answers: {
			kept: answer('holds', 0.95),
			broken: answer('violated', 0.9),
			unsure: answer('holds', 0.6),
			flipped: answer('not_shown', 0.7),
		},
	};
	const flags = flagAnswers(request, first, reordered);

	assert.deepEqual(
		flags.map((flag) => [flag.name, flag.answer, flag.reorderedAnswer]),
		[
			['broken', 'violated', 'violated'],
			['unsure', 'holds', 'holds'],
			['flipped', 'holds', 'not_shown'],
		],
	);
	assert.equal(flags[0]?.instructions, 'Is it broken?');
	assert.throws(
		() => flagAnswers(request, { model: 'jev', usage, answers: { kept: answer('holds', 0.95) } }, reordered),
		/no answer for broken/,
	);
});

test('asks every question a second time with the options reversed', async () => {
	const orders: string[][] = [];
	const request = composeRulePort({ rule: 'source: type.inbound', files: [], diff: null, extra: {} });
	const report = await runRulePort(
		request,
		jev('test-key', async (_url, init) => {
			const body: unknown = JSON.parse(String(init?.body));
			const questions = typeof body === 'object' && body !== null && 'questions' in body ? body.questions : undefined;
			const first =
				typeof questions === 'object' && questions !== null && 'null_handling' in questions
					? questions.null_handling
					: undefined;
			orders.push(
				typeof first === 'object' &&
					first !== null &&
					'criteria' in first &&
					typeof first.criteria === 'object' &&
					first.criteria !== null
					? Object.keys(first.criteria)
					: [],
			);
			const answers = Object.fromEntries(Object.keys(request.questions).map((name) => [name, answer('holds', 0.95)]));

			return Response.json({ model: 'jev', answers, usage: { input_tokens: 5, output_tokens: 1, cost: 0.0001 } });
		}),
	);

	assert.deepEqual(
		orders.toSorted((a, b) => a.join().localeCompare(b.join())),
		[
			['holds', 'violated', 'not_shown'],
			['not_shown', 'violated', 'holds'],
		],
	);
	assert.match(
		report.summary,
		/^rule-port: 0 of 8 answers need a look \(jev, asked twice, 5 input tokens each, \$0\.000200\)$/,
	);
});
