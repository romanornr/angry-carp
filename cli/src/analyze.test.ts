import assert from 'node:assert/strict';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run, entry, tempDirectory, analysisPreload, denyNetwork } from './fixtures/cli.ts';

const original = 'From: private-name <private-user@sender.example.com>\r\n' +
  'DKIM-Signature: d=private-invalid/path?secret; s=test\r\n' +
  'Content-Type: text/html; charset=utf-8\r\n\r\n' +
  '<img src="https://image.example.org/private-logo" alt="private-alt">' +
  '<a href="https://private-user@action.example.com/private-path?private-query">private-body</a>';

test('CLI displays findings without content, writes only on request, and refuses overwrite', async (t) => {
  const folder = await tempDirectory(t);
  const input = join(folder, 'original.eml');
  const output = join(folder, 'private.json');
  await writeFile(input, original);
  const args = ['--import', analysisPreload, entry, 'analyze', input];
  const displayed = await run(process.execPath, args, { timeout: 10_000 });
  assert.match(displayed.stdout, /An image and link use different domains/);
  assert.doesNotMatch(displayed.stdout + displayed.stderr, /private-/);
  assert.deepEqual(await readdir(folder), ['original.eml']);
  await run(process.execPath, [...args, '--json', output], { timeout: 10_000 });
  const saved = await readFile(output, 'utf8');
  assert.match(saved, /private-body/);
  assert.equal((await stat(output)).mode & 0o777, 0o600);
  await assert.rejects(run(process.execPath, [...args, '--json', output]), { constructor: Error, code: 2, stdout: '' });
  assert.equal(await readFile(output, 'utf8'), saved);
  const notesPath = join(folder, 'reviewed-notes.json');
  await writeFile(notesPath, JSON.stringify([{ url: 'https://support.example.org/advisory', retrievedAt: '2026-09-22T00:00:00Z',
    displayedDate: null, claim: 'Reviewed source claim.', providedBy: 'operator', sourceAuthority: 'unknown', relation: 'context',
    subjectHosts: [], messageDateApplicability: 'unknown' }]));
  const withNotes = join(folder, 'notes-analysis.json');
  await run(process.execPath, [...args, '--source-notes', notesPath, '--json', withNotes], { timeout: 10_000 });
  const noted = JSON.parse(await readFile(withNotes, 'utf8'));
  assert.equal(noted.sourceNotes[0].claim, 'Reviewed source claim.');
  assert.equal(noted.sourceNotes[0].acquisition, 'caller_supplied_note');
  assert.equal(noted.sourceNotes[0].verification, 'not_performed');
});

test('pipe and PTY output obey stdout color policy, even when FORCE_COLOR conflicts', async () => {
  const args = ['--import', analysisPreload, entry, 'analyze', fileURLToPath(new URL('../../assets/demo/demo.eml', import.meta.url))];
  const command = [process.execPath, ...args].map(value => "'" + value.replaceAll("'", "'\\''") + "'").join(' ');

  for (const variables of [{}, { NO_COLOR: '' }, { NO_COLOR: '0' }, { NODE_DISABLE_COLORS: '1' }, { TERM: 'dumb' }]) {
    const env = { ...process.env, TERM: 'xterm-256color', NO_COLOR: '', NODE_DISABLE_COLORS: '', FORCE_COLOR: '1', ...variables };
    const piped = await run(process.execPath, args, { env, timeout: 10_000 });
    assert.ok(piped.stdout.includes('\nWARNING: Likely phishing\n'));
    assert.ok(!piped.stdout.includes('\x1b'));
    const tty = await run('script', ['-qefc', command, '/dev/null'], { env, timeout: 10_000 });
    if (env.NO_COLOR || env.NODE_DISABLE_COLORS || env.TERM === 'dumb') assert.ok(!tty.stdout.includes('\x1b'));
    else assert.ok(tty.stdout.includes('\x1b[1mWHY THIS WAS FLAGGED\x1b[22m'));
  }
});

test('default output retains records; JSON and private exports do not depend on presentation', async (t) => {
  const folder = await tempDirectory(t);
  const input = join(folder, 'sample.eml');
  await writeFile(input, 'Subject: Hello\r\n\r\nOrdinary private body');
  const args = ['--import', analysisPreload, entry, 'analyze', input];
  const plain = await run(process.execPath, [...args, '--format', 'json', '--output', join(folder, 'packet.json'), '--json', join(folder, 'full.json')]);
  const detailed = await run(process.execPath, [...args, '--summary', '--format', 'json', '--output', join(folder, 'packet-details.json'), '--json', join(folder, 'full-details.json')]);
  assert.equal(detailed.stdout, plain.stdout);
  assert.equal(await readFile(join(folder, 'packet.json'), 'utf8'), plain.stdout);
  assert.equal(await readFile(join(folder, 'packet-details.json'), 'utf8'), plain.stdout);
  assert.equal(await readFile(join(folder, 'full.json'), 'utf8'), await readFile(join(folder, 'full-details.json'), 'utf8'));
  await writeFile(input, original);
  const text = await run(process.execPath, args);
  const summary = await run(process.execPath, [...args, '--summary']);
  assert.doesNotMatch(summary.stdout, /RECORDED EVIDENCE|Registrations|Network registrations|Coverage:/);
  assert.match(summary.stdout, /An image and link use different domains/);
  assert.ok(text.stdout.startsWith('RECORDED EVIDENCE\n'));
  assert.ok(summary.stdout.startsWith('WARNING: Suspicious email\n'));
  const headings = ['RECORDED EVIDENCE', 'Coverage:', 'Reporting candidates', 'Registrations', 'Network registrations', 'WARNING: Suspicious email'];
  const offsets = headings.map(heading => text.stdout.indexOf(heading));
  assert.ok(offsets.every((at, index) => at >= 0 && (index === 0 || at > offsets[index - 1])), 'expected all headings in order');
  assert.match(text.stdout, /Image host\s+image\.example\.org/);
  assert.match(text.stdout, /http_error\/503/);
  assert.doesNotMatch(text.stdout, /private-/);
  await assert.rejects(run(process.execPath, [...args, '--output', join(folder, 'missing', 'packet.json')]), {
    constructor: Error, code: 4, stdout: /An image and link use different domains/, stderr: /saving failed/,
  });
});

test('offline CLI preserves private JSON and assessment JSON while disclosing disabled lookups', async (t) => {
  const folder = await tempDirectory(t);
  const input = fileURLToPath(new URL('../../assets/demo/demo.eml', import.meta.url));
  const args = ['--import', denyNetwork, entry, 'analyze', input, '--offline'];
  const saved = join(folder, 'private.json');
  const packet = join(folder, 'packet.json');
  const result = await run(process.execPath, [...args, '--format', 'json', '--output', packet, '--json', saved]);
  assert.equal(await readFile(packet, 'utf8'), result.stdout);
  const analysis = JSON.parse(await readFile(saved, 'utf8'));
  assert.equal(analysis.kind, 'analyzed');
  assert.deepEqual(analysis.lookupPermission, { dns: false, rdap: false, ipRdap: false });
  assert.deepEqual(analysis.retries, []);
  assert.match(JSON.stringify(analysis.findings), /concealed_google_saml_recipient_lookalike/);
  const exported = JSON.parse(result.stdout);
  assert.partialDeepStrictEqual(exported.analysis.skippedChecks, [{ reason: 'offline' }]);
  assert.partialDeepStrictEqual(exported.assessmentEvidence, [{
    id: 'lookup_permission', text: 'DNS, domain registration and IP registration lookups were switched off.',
  }]);
  assert.equal('lookupPermission' in exported.analysis, false);

  for (const options of [[], ['--summary']]) {
    const text = await run(process.execPath, [...args, ...options]);
    assert.match(text.stdout, /WARNING: Likely phishing/);
    assert.match(text.stdout, /DNS, domain registration and IP registration lookups were switched off/);
  }
});
