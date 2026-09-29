import { readFileSync } from 'node:fs';
import type { ChoiceQuestion, SystemOneResult } from '@typesafe-ai/sdk';
import { checkRange, git } from './git.ts';
import { costOf, judgeOnly, type Ask, type Report, type State } from './request.ts';

// Bump the version whenever a question changes, so saved runs stay comparable.
const pack = 'rule-port/2';
const minConfidence = 0.8;

export const obligationCriteria = {
	holds: 'The supplied material shows the obligation is met.',
	violated: 'The supplied material contradicts the obligation.',
	not_shown: 'The supplied material does not show whether the obligation is met.',
} as const;

// Same options in reverse order. An answer that changes with option order is a guess, whatever its confidence.
const reversedCriteria: typeof obligationCriteria = { not_shown: obligationCriteria.not_shown, violated: obligationCriteria.violated, holds: obligationCriteria.holds };

export type Obligation = ChoiceQuestion<typeof obligationCriteria> & { instructions: string };
export type Obligations = Record<string, Obligation>;
export type RulePortRequest = { pack: string; state: State; questions: Obligations };
export type Flag = { name: string; answer: string; confidence: number; reorderedAnswer: string; instructions: string };

export function obligation(instructions: string): Obligation {
	return { type: 'choice', instructions: `${instructions}${judgeOnly}`, criteria: obligationCriteria };
}

// Drawn from the obligations that recurred across the hand-assembled reviews of the WordPress port.
const obligations: Obligations = {
	null_handling: obligation('Do absent or null evidence values stay null or unavailable in `state.files` and `state.diff`, as MQL requires, instead of becoming a false no-match?'),
	exclusion_scope: obligation('Does every exclusion (a `not` clause) in `state.upstream_rule` apply to exactly the same branches in the implementation and its fixtures?'),
	literal_data: obligation('Is every value taken from the email treated as literal data, never compiled or evaluated as a pattern or code?'),
	resource_limits: obligation('Are loops, scans and pattern matches over email-derived input bounded and charged to the cost limit before the expensive work runs?'),
	shared_state: obligation('Does evaluation leave shared compiled-program state unmodified, so concurrent evaluations cannot affect each other?'),
	branch_tests: obligation('Do the tests include, for each branch of `state.upstream_rule`, at least one case that matches and one that does not?'),
	unavailable_tests: obligation('Do the tests cover missing or unparseable evidence, expecting an incomplete result rather than a match or a no-match?'),
	parity_claims: obligation('Do the implementation, tests and comments avoid claiming equivalence with `state.upstream_rule` beyond what the fixtures show?'),
};

export type RulePortInput = { rule: string; files: { path: string; content: string }[]; diff: string | null; extra: Obligations };

export function composeRulePort(input: RulePortInput): RulePortRequest {
	const state = {
		context: 'The implementation ports one Sublime MQL detection rule to a local engine. MQL yields null for missing evidence, and the engine reports such results as incomplete.',
		upstream_rule: input.rule,
		files: input.files,
		diff: input.diff,
	};

	return { pack, state, questions: { ...obligations, ...input.extra } };
}

// Extra questions are a JSON object of names to instructions, for obligations specific to one rule.
export function parseExtraQuestions(text: string): Obligations {
	const parsed: unknown = JSON.parse(text);
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Extra questions must be a JSON object of names to instructions.');

	const extra: Obligations = {};

	for (const [name, instructions] of Object.entries(parsed)) {
		if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`Question name ${JSON.stringify(name)} must be lower snake case.`);
		if (name in obligations) throw new Error(`Question ${name} would replace a standard obligation.`);
		if (typeof instructions !== 'string' || instructions.trim() === '') throw new Error(`Question ${name} needs non-empty instructions.`);
		extra[name] = obligation(instructions);
	}

	return extra;
}

export function readRulePort(options: { rule: string; files: string[]; diff?: string; questions?: string }): RulePortRequest {
	return composeRulePort({
		rule: readFileSync(options.rule, 'utf8'),
		files: options.files.map(path => ({ path, content: readFileSync(path, 'utf8') })),
		diff: options.diff === undefined ? null : git(['diff', '--end-of-options', checkRange(options.diff)]),
		extra: options.questions === undefined ? {} : parseExtraQuestions(readFileSync(options.questions, 'utf8')),
	});
}

export function withReversedOptions(questions: Obligations): Obligations {
	return Object.fromEntries(Object.entries(questions).map(([name, question]) => [name, { ...question, criteria: reversedCriteria }]));
}

// An answer needs a look when it is not "holds", when Jev is unsure, or when reordering the options changes it.
export function flagAnswers(request: RulePortRequest, result: SystemOneResult<Obligations>, reordered: SystemOneResult<Obligations>): Flag[] {
	const flags: Flag[] = [];

	for (const [name, question] of Object.entries(request.questions)) {
		const answer = result.answers[name];
		const reorderedAnswer = reordered.answers[name];
		if (answer === undefined || reorderedAnswer === undefined) throw new Error(`Jev returned no answer for ${name}.`);

		if (answer.choice !== 'holds' || answer.confidence < minConfidence || reorderedAnswer.choice !== answer.choice) {
			flags.push({ name, answer: answer.choice, confidence: answer.confidence, reorderedAnswer: reorderedAnswer.choice, instructions: question.instructions.replace(judgeOnly, '') });
		}
	}

	return flags;
}

function describe(flag: Flag): string {
	const stability = flag.reorderedAnswer === flag.answer ? '' : `, but ${flag.reorderedAnswer} with options reordered`;

	return `${flag.name}: ${flag.answer}, confidence ${flag.confidence.toFixed(2)}${stability}\n  ${flag.instructions}`;
}

export async function runRulePort(request: RulePortRequest, ask: Ask): Promise<Report> {
	const [result, reordered] = await Promise.all([ask(request.state, request.questions), ask(request.state, withReversedOptions(request.questions))]);
	const flags = flagAnswers(request, result, reordered);
	const cost = costOf(result) + costOf(reordered);

	return {
		summary: `rule-port: ${flags.length} of ${Object.keys(request.questions).length} answers need a look (${result.model}, asked twice, ${result.usage.input_tokens} input tokens each, $${cost.toFixed(6)})`,
		findings: flags.map(describe),
		record: { ...request, result, reordered, flags },
	};
}
