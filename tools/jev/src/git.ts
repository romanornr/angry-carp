import { execFileSync } from 'node:child_process';

export function git(args: string[]): string {
	return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

// A range starting with "-" would be read as a git option, such as --output, which writes files.
export function checkRange(range: string): string {
	if (range.startsWith('-')) throw new Error(`Diff range ${JSON.stringify(range)} must not start with "-".`);

	return range;
}
