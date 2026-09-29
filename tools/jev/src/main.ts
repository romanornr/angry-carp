import { mkdir, writeFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { APIError, TypeSafeError } from '@typesafe-ai/sdk';
import { ask, flagAnswers, model } from './request.ts';
import { readRulePort } from './rule-port.ts';

const usage = `Usage: npm run jev -- rule-port --rule <upstream.yml> [--file <path>]... [--diff <range>] [--questions <extra.json>] [--preview]

Asks Jev whether a rule port keeps the upstream rule's obligations, and prints the answers that need a look.
--preview prints the request without sending it. Otherwise JEV_API_KEY must be set, for example in the root .env.`;

// Runs stay under the Git-ignored .scratch/ because TypeSafe's terms forbid publishing benchmarks of the service.
const runsDirectory = fileURLToPath(new URL('../../../.scratch/jev/', import.meta.url));

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: {
		rule: { type: 'string' },
		file: { type: 'string', multiple: true, default: [] },
		diff: { type: 'string' },
		questions: { type: 'string' },
		preview: { type: 'boolean', default: false },
	},
});

if (positionals.length !== 1 || positionals[0] !== 'rule-port' || values.rule === undefined || (values.file.length === 0 && values.diff === undefined)) {
	console.error(usage);
	process.exit(2);
}

const request = readRulePort({ rule: values.rule, files: values.file, diff: values.diff, questions: values.questions });

if (values.preview) {
	console.log(JSON.stringify({ model, ...request }, null, 2));
	process.exit(0);
}

const apiKey = process.env.JEV_API_KEY?.trim();

if (!apiKey) {
	console.error('Set JEV_API_KEY before sending a request. See tools/jev/README.md.');
	process.exit(2);
}

try {
	const result = await ask(request, apiKey);
	const flags = flagAnswers(request, result);
	const directory = `${runsDirectory}${request.check}/`;
	const path = `${directory}${new Date().toISOString().replaceAll(':', '-')}.json`;
	await mkdir(directory, { recursive: true });
	await writeFile(path, `${JSON.stringify({ ...request, result, flags }, null, 2)}\n`, { flag: 'wx' });

	const cost = 'cost' in result.usage && typeof result.usage.cost === 'number' ? `, $${result.usage.cost.toFixed(6)}` : '';

	console.log(`${request.check}: ${flags.length} of ${Object.keys(request.questions).length} answers need a look (${result.model}, ${result.usage.input_tokens} input tokens${cost})`);

	for (const flag of flags) console.log(`\n${flag.name}: ${flag.answer}, confidence ${flag.confidence.toFixed(2)}\n  ${flag.instructions}`);

	console.log(`\nSaved ${relative(process.cwd(), path)}`);
} catch (error) {
	// The service enforces its own state limit and names it in the body, such as max_tokens_exceeded.
	if (error instanceof APIError) console.error(`Jev request failed: ${error.name}, HTTP ${error.status}: ${JSON.stringify(error.body)}`);
	else if (error instanceof TypeSafeError) console.error(`Jev request failed: ${error.name}`);
	else throw error;
	process.exitCode = 1;
}
