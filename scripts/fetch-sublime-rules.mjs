/**
 * Materializes verified Sublime fixtures at their existing test paths.
 * Historical manifests remain independent of the production pin.
 * The shared downloader owns staging cleanup before this process exits.
 */
import { copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as v from 'valibot';
import { defaultCacheRoot, ensureRulePack, gitBlobHash, pinnedSublimeRules } from '../core/src/node/sublime-rule-pack.ts';

const hash = v.pipe(v.string(), v.regex(/^[0-9a-f]{40}$/));
const manifestSchema = v.pipe(v.array(v.strictObject({
  file: v.pipe(v.string(), v.regex(/^[^/\\:]+\.yml$/), v.check(value => value !== '.' && value !== '..')),
  path: v.pipe(v.string(), v.regex(/^detection-rules\/[^/\\:]+\.yml$/)), commit: hash, blob: hash,
})), v.minLength(1), v.check(entries => new Set(entries.map(entry => entry.file)).size === entries.length));
const controller = new AbortController();
const interrupt = () => controller.abort();
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
const timer = setTimeout(() => controller.abort(new DOMException('Acquisition deadline', 'TimeoutError')), 60_000);
const packs = new Map();

async function packFor(commit) {
  if (packs.has(commit)) return packs.get(commit);
  const pack = await ensureRulePack({ commit, cacheRoot: defaultCacheRoot(), allowNetwork: true, signal: controller.signal });
  if (pack.kind !== 'ready') throw new Error(pack.reason);
  process.stdout.write(`${commit}: ${pack.fetched ? 'fetched' : 'cached'}\n`);
  packs.set(commit, pack);

  return pack;
}

try {
  const pin = await packFor(pinnedSublimeRules().commit);
  process.stdout.write(`Pinned pack root: ${pin.directory}\n`);

  for (const folder of ['fields/rules', 'upstream', 'wordpress', 'candidates']) {
    const directory = fileURLToPath(new URL(`../mql/testdata/${folder}/`, import.meta.url));
    const entries = v.parse(manifestSchema, JSON.parse(await readFile(join(directory, 'rules.json'), 'utf8')));

    for (const entry of entries) {
      const destination = join(directory, entry.file);
      let correct = false;

      try { correct = gitBlobHash(await readFile(destination)) === entry.blob; }
      catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }

      if (!correct) {
        const pack = await packFor(entry.commit);
        await copyFile(join(pack.directory, ...entry.path.split('/')), destination);
        if (gitBlobHash(await readFile(destination)) !== entry.blob) throw new Error('verification_failed');
      }
    }

    for (const commit of new Set(entries.map(entry => entry.commit))) await packFor(commit);
  }
} catch (error) {
  let reason = 'filesystem_error';
  if (error instanceof v.ValiError || error instanceof SyntaxError) reason = 'verification_failed';
  if (error instanceof Error && ['offline', 'cancelled', 'timeout', 'download_failed', 'rate_limited', 'invalid_archive', 'verification_failed', 'limit_exceeded', 'cache_invalid', 'filesystem_error'].includes(error.message)) reason = error.message;
  process.stderr.write(`Sublime rules unavailable (${reason}). Run once with network.\n`);
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', interrupt);
}
