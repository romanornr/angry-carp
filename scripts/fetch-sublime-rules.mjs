// Fixture revisions stay independent of the runtime pin.
// Always verify the source first because a matching local copy can hide an incorrect manifest commit.
import { hash } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as v from 'valibot';
import { Curator, defaultCacheRoot, pinnedSublimeRules, rulePackFailureMessage } from '../core/src/node/rule-pack/installation/curator.ts';
import { fixtureManifestSchema, gitBlobHash, PackError, throwIfAborted } from '../core/src/node/rule-pack/description.ts';

export async function materialize({ testdata, cacheRoot, signal }) {
  const fixtures = [];

  for (const folder of ['fields/rules', 'upstream', 'wordpress', 'candidates']) {
    const directory = join(testdata, folder);
    const entries = v.parse(fixtureManifestSchema, JSON.parse(await readFile(join(directory, 'rules.json'), 'utf8')));

    for (const entry of entries) fixtures.push({ ...entry, destination: join(directory, entry.file) });
  }

  const pin = pinnedSublimeRules().commit;
  const curator = new Curator({ cacheRoot });
  const packs = new Map();

  for (const commit of new Set([pin, ...fixtures.map(entry => entry.commit)])) {
    const pack = await curator.import({ commit, allowNetwork: true, signal });
    if (pack.kind !== 'ready') return pack;
    packs.set(commit, pack.directory);
    process.stdout.write(`${commit}: ${pack.fetched ? 'fetched' : 'cached'}\n`);
  }

  process.stdout.write(`Pinned pack root: ${packs.get(pin)}\n`);

  for (const { commit, path, blob, sha256, destination } of fixtures) {
    throwIfAborted(signal);
    const content = await readFile(join(packs.get(commit), path)).catch(error => {
      if (error.code === 'ENOENT') throw new PackError('verification_failed', { cause: error });
      throw error;
    });
    if (await gitBlobHash(content) !== blob || hash('sha256', content) !== sha256) throw new PackError('verification_failed');

    throwIfAborted(signal);

    try {
      await writeFile(destination, content, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }

    const stat = await lstat(destination);

    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== content.length || !content.equals(await readFile(destination))) {
      throw Object.assign(new PackError('verification_failed'), { path: destination });
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
  let failure;

  try {
    const testdata = fileURLToPath(new URL('../mql/testdata/', import.meta.url));
    failure = await materialize({ testdata, cacheRoot: defaultCacheRoot(), signal });
  } catch (error) {
    if (error instanceof PackError) failure = { kind: 'unavailable', reason: error.reason, path: error.path };
    else if (error instanceof v.ValiError || error instanceof SyntaxError) failure = { kind: 'unavailable', reason: 'verification_failed' };
    else failure = { kind: 'unavailable', reason: 'filesystem_error' };
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }

  if (failure) {
    if (failure.path) process.stderr.write(`Fixture ${JSON.stringify(failure.path)} does not match the verified source or is linked. Move it aside and rerun npm run mql:rules.\n`);
    else process.stderr.write(rulePackFailureMessage(failure) + '\n');
    process.exitCode = 1;
  }
}
