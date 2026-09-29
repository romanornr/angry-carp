import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChoiceResponse } from '@typesafe-ai/sdk';
import { ask, baseURL, flagAnswers, model, obligation, obligationCriteria, type CheckRequest } from './request.ts';

const request: CheckRequest = {
	check: 'test',
	pack: 'test/1',
	state: { source: 'x' },
	questions: { kept: obligation('Is it kept?'), broken: obligation('Is it broken?'), unsure: obligation('Is it unsure?') },
};

function answer(choice: keyof typeof obligationCriteria, confidence: number): ChoiceResponse<typeof obligationCriteria> {
	const probabilities = { holds: 0, violated: 0, not_shown: 0 };
	probabilities[choice] = confidence;

	return { type: 'choice', choice, confidence, probabilities };
}

test('ask sends the pinned model, state and questions through OpenRouter', async () => {
	const sent: { url: string; body: unknown; authorized: boolean }[] = [];
	const result = await ask(request, 'test-key', async (url, init) => {
		sent.push({ url, body: JSON.parse(String(init?.body)), authorized: new Headers(init?.headers).get('authorization') === 'Bearer test-key' });

		return Response.json({ model: 'typesafe/jev-1.13', answers: { kept: answer('holds', 0.95) }, usage: { input_tokens: 10, output_tokens: 1 } });
	});

	assert.equal(sent.length, 1);
	assert.equal(sent[0]?.url, `${baseURL}/v1/systemone`);
	assert.deepEqual(sent[0]?.body, { model, state: request.state, questions: request.questions });
	assert.equal(sent[0]?.authorized, true);
	assert.equal(result.answers.kept?.choice, 'holds');
});

test('flags answers other than holds and confident holds below the threshold', () => {
	const flags = flagAnswers(request, {
		model: 'jev',
		usage: { input_tokens: 1, output_tokens: 1 },
		answers: { kept: answer('holds', 0.95), broken: answer('violated', 0.9), unsure: answer('holds', 0.6) },
	});

	assert.deepEqual(flags.map(flag => [flag.name, flag.answer]), [['broken', 'violated'], ['unsure', 'holds']]);
	assert.equal(flags[0]?.instructions, 'Is it broken?');
	assert.match(request.questions.broken?.instructions ?? '', /^Is it broken\? Judge only the supplied material/);
});

test('rejects a result missing an answer', () => {
	assert.throws(() => flagAnswers(request, { model: 'jev', usage: { input_tokens: 1, output_tokens: 1 }, answers: { kept: answer('holds', 0.95) } }), /no answer for broken/);
});
