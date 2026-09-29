import { readFileSync } from 'node:fs';
import type { ChoiceQuestion, SystemOneResult } from '@typesafe-ai/sdk';
import { checkRange, git } from './git.ts';
import { costOf, judgeOnly, type Ask, type Report, type State } from './request.ts';

// Bump the version whenever a question changes, so saved runs stay comparable.
const pack = 'rule-port/1';
const minConfidence = 0.8;

export const obligationCriteria = {
	holds: 'The supplied material shows the obligation is met.',
	violated: 'The supplied material contradicts the obligation.',
	not_shown: 'The supplied material does not show whether the obligation is met.',
} as const;

export type Obligation = ChoiceQuestion<typeof obligationCriteria> & { instructions: string };
export type Obligations = Record<string, Obligation>;
export type RulePortRequest = { pack: string; state: State; questions: Obligations };
export type Flag = { name: string; answer: string; confidence: number; instructions: string };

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

// An answer needs a look when it is anything but "holds", or when Jev is unsure of it.
export function flagAnswers(request: RulePortRequest, result: SystemOneResult<Obligations>): Flag[] {
	const flags: Flag[] = [];

	for (const [name, question] of Object.entries(request.questions)) {
		const answer = result.answers[name];
		if (answer === undefined) throw new Error(`Jev returned no answer for ${name}.`);

		if (answer.choice !== 'holds' || answer.confidence < minConfidence) {
			flags.push({ name, answer: answer.choice, confidence: answer.confidence, instructions: question.instructions.replace(judgeOnly, '') });
		}
	}

	return flags;
}

export async function runRulePort(request: RulePortRequest, ask: Ask): Promise<Report> {
	const result = await ask(request.state, request.questions);
	const flags = flagAnswers(request, result);

	return {
		summary: `rule-port: ${flags.length} of ${Object.keys(request.questions).length} answers need a look (${result.model}, ${result.usage.input_tokens} input tokens, $${costOf(result).toFixed(6)})`,
		findings: flags.map(flag => `${flag.name}: ${flag.answer}, confidence ${flag.confidence.toFixed(2)}\n  ${flag.instructions}`),
		record: { ...request, result, flags },
	};
}
