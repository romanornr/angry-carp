// Points Git at the committed hooks during npm install, so the secret check needs no manual setup.
// Skipped outside a Git checkout, such as an unpacked package, where there is nothing to configure.
import { execFileSync } from 'node:child_process';

try {
	execFileSync('git', ['rev-parse', '--git-dir'], { stdio: 'ignore' });
} catch {
	process.exit(0);
}

execFileSync('git', ['config', 'core.hooksPath', '.githooks']);
