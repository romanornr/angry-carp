import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { obligation, type CheckRequest, type Obligations } from './request.ts';

// Bump the version whenever a question changes, so saved runs stay comparable.
const pack = 'rule-port/1';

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

export function composeRulePort(input: RulePortInput): CheckRequest {
	const state = {
		context: 'The implementation ports one Sublime MQL detection rule to a local engine. MQL yields null for missing evidence, and the engine reports such results as incomplete.',
		upstream_rule: input.rule,
		files: input.files,
		diff: input.diff,
	};

	return { check: 'rule-port', pack, state, questions: { ...obligations, ...input.extra } };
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

// A range starting with "-" would be read as a git option, such as --output, which writes files.
export function readDiff(range: string): string {
	if (range.startsWith('-')) throw new Error(`Diff range ${JSON.stringify(range)} must not start with "-".`);

	return execFileSync('git', ['diff', '--end-of-options', range], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

export function readRulePort(options: { rule: string; files: string[]; diff?: string; questions?: string }): CheckRequest {
	return composeRulePort({
		rule: readFileSync(options.rule, 'utf8'),
		files: options.files.map(path => ({ path, content: readFileSync(path, 'utf8') })),
		diff: options.diff === undefined ? null : readDiff(options.diff),
		extra: options.questions === undefined ? {} : parseExtraQuestions(readFileSync(options.questions, 'utf8')),
	});
}
