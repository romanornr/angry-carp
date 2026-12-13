import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const run = promisify(execFile);
export const entry = fileURLToPath(new URL('../../dist/main.js', import.meta.url));
export const analysisPreload = new URL('./analysis-preload.ts', import.meta.url).href;
export const denyNetwork = 'data:text/javascript,' + encodeURIComponent(`
  import assert from 'node:assert/strict';
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts++;
    throw new Error('Network forbidden.');
  };
  process.on('exit', () => assert.equal(attempts, 0));
`);

export async function tempDirectory(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'angry-carp-cli-'));
  t.after(() => rm(folder, { recursive: true, force: true }));

  return folder;
}
