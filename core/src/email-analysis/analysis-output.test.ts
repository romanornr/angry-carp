import assert from 'node:assert/strict';
import stringWidth from 'string-width';
import { readFile } from 'node:fs/promises';
import { stripVTControlCharacters } from 'node:util';
import { test } from 'node:test';
import { analyzeEmail } from './analyze-email.ts';
import { loadBrandDirectory } from '../node/load-brand-directory.ts';
import { analysisForModel, assessmentEvidence, formatAnalysis, formatAssessment, assessmentPacket, terminalOptions } from './analysis-output.ts';

test('assessment renders only selected records and rejects invented prose or references', () => {
  const evidence = [{ id: 'finding0', text: 'Recorded domain difference; ownership unknown.\n\u001b[31m' }];
  const selection = { concern: 'high', confidence: 'moderate', hypothesis: 'impersonation',
    evidence: [{ id: 'finding0', role: 'supports' }] };
  assert.equal(formatAssessment(selection, evidence), 'AI ASSESSMENT\nConcern: high; confidence: moderate.\n'
    + 'AI hypothesis: impersonation.\n\nSELECTED EVIDENCE\n'
    + '- supports [finding0]: Recorded domain difference; ownership\nunknown.\\u{a}\\u{1b}[31m\n'
    + 'The AI selected the conclusion and evidence. Refer to the recorded findings and\ncoverage for the complete analysis.\n');

  for (const invalid of [undefined, 'An unrelated sender.', { ...selection, explanation: 'An unrelated sender.' },
    { ...selection, evidence: [{ id: 'unrelated sender', role: 'supports' }] }]) {
    assert.throws(() => formatAssessment(invalid, evidence));
  }
});

const original = 'From: private-name <private-user@sender.example.com>\r\n' +
  'DKIM-Signature: d=private-invalid/path?secret; s=test\r\n' +
  'Content-Type: text/html; charset=utf-8\r\n\r\n' +
  '<img src="https://image.example.org/private-logo" alt="private-alt">' +
  '<a href="https://private-user@action.example.com/private-path?private-query">private-body</a>';

test('failed RDAP output distinguishes discovery from registry without exposing exception text', async (t) => {
  let failDiscovery = true;
  const bootstrapUrl = 'https://data.iana.org/rdap/dns.json';
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('dns-query')) return new Response(null, { status: 429 });

    if (!failDiscovery && url === bootstrapUrl) {
      return Response.json({ services: [[['com', 'org'], ['https://registry.example/']]] });
    }
    throw new Error('private-token-in-error', { cause: { code: 'ENOTFOUND' } });
  });
  const directory = await loadBrandDirectory();

  for (const discoveryFailure of [true, false]) {
    failDiscovery = discoveryFailure;
    const result = await analyzeEmail(new TextEncoder().encode(original), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    const output = formatAnalysis(result, { width: 100 });
    if (discoveryFailure) assert.match(output, /unavailable\/name_resolution at https:\/\/data\.iana\.org\/rdap\/dns\.json/);
    else assert.match(output, /unavailable\/name_resolution at https:\/\/registry\.example\/domain\//);
    assert.doesNotMatch(output, /private-token-in-error/);
    assert.doesNotMatch(JSON.stringify(analysisForModel(result)), /private-token-in-error|data\.iana\.org|registry\.example/);
    assert.equal(result.kind, 'analyzed');

    if (result.kind === 'analyzed') {
      assert.equal(result.routing.kind, 'assessment_required');
      assert.ok(result.retries.some(({ previousResult }) => previousResult.kind === 'unavailable'
        && previousResult.reason === 'name_resolution'));
    }
  }
});

test('the automatic model projection excludes private headers, bodies, URLs and invalid identity text', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const result = await analyzeEmail(new TextEncoder().encode(original), { network: { dns: true, rdap: true, ipRdap: true }, directory: await loadBrandDirectory(), sourceNotes: [{
    url: 'https://support.example.com/platforms', retrievedAt: '2026-09-22', displayedDate: null,
    claim: 'No desktop application.', providedBy: 'agent', sourceAuthority: 'claimed_official',
    relation: 'supports_concern', subjectHosts: ['action.example.com'], messageDateApplicability: 'unknown',
  }] });
  const projection = analysisForModel(result);
  const choices = assessmentEvidence(result);
  assert.equal(choices[0].id, 'reviewed_text');
  assert.ok(choices.some(({ id }) => id === 'finding0'));
  assert.deepEqual(choices.find(({ id }) => id === 'note0'), { id: 'note0',
    text: 'Supplied source claim: No desktop application. Source: https://support.example.com/platforms; retrieved 2026-09-22. Applicability to the message date: unknown. Not independently verified.' });
  assert.doesNotMatch(JSON.stringify(choices), /private-/);
  assert.match(JSON.stringify(projection), /image_action_domain_difference/);
  assert.doesNotMatch(JSON.stringify(projection), /private-/);
  assert.equal(result.kind, 'analyzed');
  if (result.kind === 'analyzed') assert.match(result.source.sha256 ?? '', /^[0-9a-f]{64}$/);
});

test('projection prioritizes action/mail hosts and summarizes skipped checks while retaining found RDAP', async (t) => {
  let failNetwork = false;
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));

    if (url.hostname === 'cloudflare-dns.com') {
      const name = url.searchParams.get('name');
      const types: Record<string, number> = { A: 1, AAAA: 28, MX: 15, TXT: 16, NS: 2 };
      const type = types[url.searchParams.get('type') ?? ''];
      const Answer = [];
      if (type === 1) Answer.push({ name, type: 1, TTL: 60, data: '8.8.8.8' });
      if (type === 2) Answer.push({ name, type: 2, TTL: 60, data: 'dan.ns.cloudflare.com.' });
      return Response.json({ Status: 0, TC: false, Question: [{ name, type }], Answer });
    }

    if (url.hostname === 'data.iana.org') {
      let suffixes = ['com', 'net', 'org'];
      if (url.pathname.endsWith('ipv4.json')) suffixes = ['8.8.8.0/24'];
      return Response.json({ services: [[suffixes, ['https://registry.example/']]] });
    }
    assert.equal(url.hostname, 'registry.example');
    if (url.pathname.startsWith('/domain/')) return Response.json({ objectClassName: 'domain', ldhName: url.pathname.slice(8),
      events: [{ eventAction: 'registration', eventDate: '2026-01-01T00:00:00Z' }], privateField: 'private-extra',
      entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'Example registrar']]],
        entities: [{ roles: ['abuse'], vcardArray: ['vcard', [['email', {}, 'text', 'abuse@registrar.example']]] }] }] });
    if (failNetwork) return new Response(null, { status: 503 });
    return Response.json({ objectClassName: 'ip network', startAddress: '8.8.8.0', endAddress: '8.8.8.255', ipVersion: 'v4',
      name: 'Example Network', privateField: 'private-extra' });
  });
  const tracking = Array.from({ length: 200 }, (_, index) => `<img src="https://image${index}.example.com/private">`).join('');
  const actions = Array.from({ length: 200 }, (_, index) => `<a href="https://action${index}.example.net/private">open</a>`).join('');
  const message = 'From: private-name <private-user@sender-example.com>\r\nReturn-Path: <private-user@return-example.org>\r\n' +
    'DKIM-Signature: d=signing-example.net; s=test\r\nAuthentication-Results: mx.example; dkim=pass header.d=auth-example.com\r\n' +
    'Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/html\r\n\r\n' + tracking +
    '\r\n--b\r\nContent-Type: text/html\r\n\r\n' + actions + '\r\n--b--\r\n';
  const result = await analyzeEmail(new TextEncoder().encode(message), { network: { dns: true, rdap: true, ipRdap: true }, directory: await loadBrandDirectory() });
  const projection = analysisForModel(result);
  assert.equal(projection.kind, 'analyzed');
  if (projection.kind !== 'analyzed') return;
  assert.equal(projection.hosts[0].role, 'action');

  // Enough action occurrences may also fill the disclosure cap. Deduplication must retain each mail role.
  for (const role of ['from', 'return-path', 'signature', 'authentication']) assert.ok(projection.hosts.some((host) => host.role === role), role);

  assert.ok(projection.checks.length <= 36);
  assert.ok(projection.registrations.length <= 6);
  assert.ok(projection.skippedChecks.some(({ count }) => count > 100));
  assert.ok(projection.registrations.some((record) => 'events' in record && record.events?.[0].eventDate === '2026-01-01T00:00:00Z'));
  assert.equal('networks' in projection, false);
  assert.equal('reportingCandidates' in projection, false);
  assert.doesNotMatch(JSON.stringify(projection), /8\.8\.8\.8|Example Network/);
  assert.doesNotMatch(JSON.stringify(projection), /private-/);
  assert.ok(JSON.stringify(projection).length < 60_000);
  const displayed = formatAnalysis(result, { width: 100 });
  assert.match(displayed, /registration|Registrations/);
  assert.match(displayed, /2026-01-01T00:00:00Z/);
  assert.match(displayed, /https:\/\/registry.example\/domain\//);
  assert.doesNotMatch(displayed, /private-/);

  assert.match(displayed, /Example Network; range 8\.8\.8\.0 to 8\.8\.8\.255/);
  assert.match(displayed, /Source: https:\/\/registry\.example\/ip\/8\.8\.8\.8; retrieved/);
  failNetwork = true;
  const single = await analyzeEmail(new TextEncoder().encode(original), { network: { dns: true, rdap: true, ipRdap: true }, directory: await loadBrandDirectory() });
  assert.equal(single.kind, 'analyzed');
  if (single.kind !== 'analyzed') return;
  assert.ok(single.reportingCandidates.some(({ provider }) => provider === 'Example registrar'));
  assert.ok(single.reportingCandidates.some(({ provider, serviceRole }) => provider === 'cloudflare' && serviceRole === 'dns'));
  const selected = analysisForModel(single);
  assert.equal(selected.kind, 'analyzed');
  if (selected.kind !== 'analyzed') return;
  assert.ok(selected.checks.some(({ id, kind, httpStatus }) => id.startsWith('ip') && kind === 'http_error' && httpStatus === 503));
  assert.equal(selected.routing.kind, 'assessment_required');
  if (selected.routing.kind === 'assessment_required') assert.ok(selected.routing.gaps.some(({ sourceId }) => sourceId.startsWith('ip')));
  assert.doesNotMatch(JSON.stringify(selected), /Example registrar|Example Network|abuse@registrar|serviceRole|reverse-proxy/);
  const rendered = formatAnalysis(single, { width: 100 });
  assert.match(rendered, /abuse@registrar\.example/);
  assert.match(rendered, /Nameservers support a DNS relationship/);
  assert.match(rendered, /Select Phishing & Malware/);
  assert.match(rendered, /Network registrations \(records, not verified service roles\)/);
  assert.match(rendered, /Source: https:\/\/registry\.example\/domain\/example\.com; retrieved/);
});

test('authentication domains stay distinct and terminal escaping retains astral format characters', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const text = 'Authentication-Results: mx.example; dkim=pass header.d=first.example.com; dkim=pass header.i=private-user@second.example.com\r\n\r\nBody';
  const result = await analyzeEmail(new TextEncoder().encode(text), { network: { dns: true, rdap: true, ipRdap: true }, directory: await loadBrandDirectory() });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  assert.match(formatAnalysis(result, { width: 100 }), /DKIM=pass \(header.d domain=first.example.com\)/);
  assert.match(formatAnalysis(result, { width: 100 }), /DKIM=pass \(header.i domain=second.example.com\)/);
  assert.doesNotMatch(formatAnalysis(result, { width: 100 }), /private-user/);
  result.findings.push({ kind: 'observation', code: 'test', text: 'x\u{e0041}\u{1d173}\u001b', evidenceIds: [] });
  assert.ok(formatAnalysis(result, { width: 100 }).includes('x\\u{e0041}\\u{1d173}\\u{1b}'));
});

test('input failure projection also excludes source metadata', async () => {
  const result = await analyzeEmail(new Uint8Array(), { network: { dns: true, rdap: true, ipRdap: true }, directory: await loadBrandDirectory() });
  assert.deepEqual(analysisForModel(result), { kind: 'input_failure', reason: 'input_limit' });
});

test('demo summary and clean summary have stable plain text; formatting leaves machine evidence untouched', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));

    if (url.hostname === 'cloudflare-dns.com') {
      const types: Record<string, number> = { A: 1, AAAA: 28, MX: 15, TXT: 16, NS: 2 };
      return Response.json({ Status: 0, TC: false, Question: [{ name: url.searchParams.get('name'), type: types[url.searchParams.get('type') ?? ''] }], Answer: [] });
    }
    if (url.hostname === 'data.iana.org') return Response.json({ services: [[['com'], ['https://registry.example/']]] });
    assert.equal(url.hostname, 'registry.example', 'message links must never be opened');

    return new Response(null, { status: 404 });
  });
  const directory = await loadBrandDirectory();
  const demo = await analyzeEmail(await readFile(new URL('../../../assets/demo/demo.eml', import.meta.url)), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  const before = JSON.stringify({ demo, packet: assessmentPacket(demo), model: analysisForModel(demo), evidence: assessmentEvidence(demo) });
  assert.equal(formatAnalysis(demo, { summary: true }), `WARNING: Likely phishing
This Google SAML sign-in link is disguised and fills in an imitation of your
address.
Together, that points to an attempt to steal your password.
We did not check where the link leads.
3 warning signs found
No email link was opened.

WHY THIS WAS FLAGGED
  ! Hidden characters pad the subject
    The subject contains 150 hidden characters, including a run of 150.
  ! A link hides invisible characters
    The link's web address hides 1 invisible character. Browsers drop it, so the
    link works while its real spelling stays hidden.
  ! The sign-in link imitates your address
    It fills in the same name before the @, but on a domain made to look like
    yours.

CONTEXT
  - This Google SAML sign-in link can pass you to someone else's login page
    Companies can set up Google to send sign-ins to their own login page, and
    this link picks one of those. Seeing google.com in the link doesn't tell you
    who runs that page.

No supported reporting lead was found in this run.
Omit --summary for recorded evidence, registrations and check limitations.
`);
  assert.doesNotMatch(formatAnalysis(demo, { summary: true }), /jane|sso_profile|login_hint|demo-profile/);
  assert.doesNotMatch(formatAnalysis(demo), /jane|demo-profile/);
  const detailed = formatAnalysis(demo);
  assert.match(detailed, /\[finding0\] concern \/ invisible_character_stuffing/);
  assert.match(detailed, /Evidence: message\/p0\/header2/);
  assert.equal(JSON.stringify({ demo, packet: assessmentPacket(demo), model: analysisForModel(demo), evidence: assessmentEvidence(demo) }), before);
  const clean = await analyzeEmail(new TextEncoder().encode('Subject: Hello\r\n\r\nHello'), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(formatAnalysis(clean, { summary: true }), `No warning signs found. This is not a safety verdict.
No email link was opened.

No supported reporting lead was found in this run.
Omit --summary for recorded evidence, registrations and check limitations.
`);
});

test('incomplete checks, input failures, caps, unknown codes and finding limits stay visible', async () => {
  const directory = await loadBrandDirectory();
  const failed = await analyzeEmail(new Uint8Array(), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(formatAnalysis(failed), 'The message could not be analyzed.\nThe file is empty or exceeds the message size limit.\n');
  const parsed = await analyzeEmail(new TextEncoder().encode('Subject: Hello\r\n\r\nHello'), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  const result = { ...parsed };
  if (result.kind !== 'analyzed') assert.fail('Expected parsed fixture');

  for (const count of [0, 1, 3, 4]) {
    result.findings = Array.from({ length: count }, (_, index) => ({ kind: 'concern', code: 'toString', text: `Retained record ${index}`, evidenceIds: [`source${index}`] }));
    result.findings.push(...Array.from({ length: count }, (_, index) => ({ kind: 'observation' as const, code: 'future_note', text: `Retained note ${index}`, evidenceIds: [] })));
    const output = formatAnalysis(result, { summary: true });
    if (count) assert.ok(output.includes(`${count} warning ${count === 1 ? 'sign' : 'signs'} found\n`));
    else assert.ok(output.startsWith('No warning signs found.'));
    assert.equal(output.match(/! Another finding needs review/g)?.length ?? 0, Math.min(count, 3));
    assert.equal(output.match(/- Another observation was recorded/g)?.length ?? 0, Math.min(count, 3));

    if (count === 4) {
      assert.match(output, /and 1 more warning sign; omit --summary for full evidence/);
      assert.match(output, /and 1 more note; omit --summary for full evidence/);
      const details = formatAnalysis(result);
      assert.equal(details.match(/! Another finding needs review/g)?.length, 4);
      assert.match(details, /\[finding3\] concern \/ toString: Retained record 3/);
      assert.match(details, /Evidence: source3/);
    }
  }

  const limited: typeof result = { ...result, routing: { kind: 'assessment_required', reason: 'concerns_detected', gaps: [{ sourceId: 'message', reason: 'finding_limit' }] } };
  assert.match(formatAnalysis(limited), /count includes only recorded findings/);
  assert.match(formatAnalysis(limited), /Some checks could not finish/);
  const incomplete: typeof result = { ...limited, findings: [], routing: { kind: 'assessment_required', reason: 'incomplete_checks', gaps: [{ sourceId: 'message', reason: 'finding_limit' }] } };
  assert.ok(formatAnalysis(incomplete).includes('\nSome checks could not finish\n'));
  assert.match(formatAnalysis(incomplete), /Some content or comparison checks were limited/);
  assert.doesNotMatch(formatAnalysis(incomplete), /WHAT TO DO/);
  assert.doesNotMatch(formatAnalysis(incomplete), /No warning signs found|signing in/);
});

test('terminal policy suppresses color for pipes, dumb terminals and explicit environment settings', () => {
  assert.deepEqual(terminalOptions({ isTTY: false, columns: 120 }, { FORCE_COLOR: '1' }), { width: 80, color: false });
  assert.deepEqual(terminalOptions({ isTTY: true, columns: 40 }, {}), { width: 40, color: true });
  assert.equal(terminalOptions({ isTTY: true }, { NO_COLOR: '' }).color, true);

  for (const env of [{ NO_COLOR: '0' }, { NO_COLOR: '1' }, { TERM: 'dumb' }, { NODE_DISABLE_COLORS: '1' }]) {
    assert.equal(terminalOptions({ isTTY: true }, { ...env, FORCE_COLOR: '1' }).color, false);
  }
});

test('wrapping respects visible widths and escapes terminal instructions before applying color', () => {
  const selection = { concern: 'low', confidence: 'low', hypothesis: 'no_specific_deception', evidence: [{ id: 'finding0', role: 'context' }] };
  const text = '漢字'.repeat(15) + ' q\u0301'.repeat(15) + ' 👍🏽'.repeat(15) + ' ' + 'identifier'.repeat(25)
    + '\nWHAT TO DO\r\u001b[2J\u009b31m\u001b]8;;https://untrusted.example\u0007link\u001b]8;;\u0007\u202e';

  for (const width of [20, 40, 80, 120]) {
    const output = formatAssessment(selection, [{ id: 'finding0', text }], { width, color: false });
    assert.ok(output.split('\n').every(line => stringWidth(line) <= Math.min(width, 100)));
    assert.ok(!['\x1b', '\x9b', '\r', '\u202e'].some(control => output.includes(control)));
    assert.ok(output.includes('q\u0301'));
    assert.ok(output.includes('👍🏽'));
    assert.doesNotMatch(output, /^\p{Mark}/mu, 'combining marks must stay with their base');
    const joined = output.replaceAll('\n', '');
    assert.match(joined, /\\u\{a\}WHAT ?TO ?DO\\u\{d\}\\u\{1b\}\[2J/);
    assert.match(joined, /\\u\{9b\}31m/);
    const colored = formatAssessment(selection, [{ id: 'finding0', text }], { width, color: true });
    assert.ok(colored.includes('\u001b[1mAI ASSESSMENT'));
    assert.equal(colored.replaceAll('\u001b[1m', '').replaceAll('\u001b[22m', ''), output);
  }
});

test('quoted signals, partial subjects and authentication claims retain their qualifications', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const subject = Buffer.from('Security ' + '\u180e'.repeat(150)).toString('base64');
  const result = await analyzeEmail(new TextEncoder().encode(`Subject: =?utf-8?B?${subject}?= =?unsupported?B?AAAA?=\r\n`
    + 'Authentication-Results: receiver.example; dkim=pass\r\nContent-Type: text/html; charset=utf-8\r\n\r\n'
    + '<blockquote><script>alert(1)</script><a href="https://google.com/accounts/samlredirect?sso_profile=secret">Login</a></blockquote>'),
  { network: { dns: true, rdap: true, ipRdap: true }, directory: await loadBrandDirectory() });
  const displayed = formatAnalysis(result);
  assert.match(displayed, /Only the\s+readable part was counted/);
  assert.match(displayed, /In quoted content:/);
  assert.match(displayed, /supplied header claim/);
  assert.doesNotMatch(displayed, /sso_profile=secret/);
  if (result.kind !== 'analyzed') assert.fail('Expected parsed message');
  assert.ok(result.findings.some(({ code, kind }) => code === 'html_script_construct' && kind === 'observation'));
});

test('domain evidence remains visible and style does not depend on the finding wording', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const result = await analyzeEmail(new TextEncoder().encode(original), { network: { dns: true, rdap: true, ipRdap: true }, directory: await loadBrandDirectory() });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  const plain = formatAnalysis(result);
  assert.ok(plain.includes('\nWARNING: Suspicious email\n'));
  assert.match(plain, /image\.example\.org/);
  assert.match(plain, /action\.example\.com/);
  assert.doesNotMatch(plain, /WHAT TO DO|signing in|private-/);
  const updated = { ...result, findings: [{ kind: 'concern' as const, code: 'future_test', text: 'Wording that contains no warning prefix', evidenceIds: [] }] };
  const styled = formatAnalysis(updated, { color: true });
  assert.ok(styled.includes('\u001b[33m  ! Another finding needs review\u001b[39m'));
  const stripped = stripVTControlCharacters(styled);
  assert.equal(stripped, formatAnalysis(updated));
});

test('offline disclosure survives empty plans, every text view and assessment projection', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected network'); });
  const directory = await loadBrandDirectory();
  const network = { dns: false, rdap: false, ipRdap: false };
  const result = await analyzeEmail(Buffer.from('Subject: Hello\r\n\r\nHello'), { directory, network });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.routing, { kind: 'no_concerns_detected' });
  assert.deepEqual(result.lookupPermission, network);
  const disclosure = 'DNS, domain registration and IP registration lookups were switched off.';
  const firstLines = 'The checks that ran found no warning signs.\n' + disclosure + '\nThis is not a safety verdict.';

  for (const summary of [false, true]) {
    const text = formatAnalysis(result, { summary, width: 100 });
    assert.ok(text.includes(firstLines));
    assert.doesNotMatch(text, /could not finish/);
    if (summary) assert.ok(text.startsWith(firstLines));
  }

  assert.deepEqual(assessmentPacket(result).assessmentEvidence, [{ id: 'lookup_permission', text: disclosure }]);
  const projection = analysisForModel(result);
  assert.equal('lookupPermission' in projection, false);
  if (projection.kind !== 'analyzed') assert.fail('Expected projection');
  assert.deepEqual(projection.skippedChecks, []);
  const failed = await analyzeEmail(new Uint8Array(), { directory, network });
  assert.equal(failed.kind, 'input_failure');
  assert.ok(formatAnalysis(failed).includes(disclosure));
  assert.equal(fetch.mock.callCount(), 0);
});

test('offline concerns, authentication claims and local gaps retain their meaning and citable limitation', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected network'); });
  const directory = await loadBrandDirectory();
  const network = { dns: false, rdap: false, ipRdap: false };
  const demo = await analyzeEmail(await readFile(new URL('../../../assets/demo/demo.eml', import.meta.url)), { directory, network });
  assert.equal(demo.kind, 'analyzed');
  if (demo.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.ok(demo.findings.some(finding => finding.code === 'concealed_google_saml_recipient_lookalike'));
  assert.match(formatAnalysis(demo), /WARNING: Likely phishing/);
  const packet = assessmentPacket(demo);
  assert.ok(packet.assessmentEvidence.some(record => record.id === 'lookup_permission'));
  assert.match(formatAssessment({ concern: 'high', confidence: 'moderate', hypothesis: 'credential_theft',
    evidence: [{ id: 'lookup_permission', role: 'context' }] }, packet.assessmentEvidence), /lookups\s+were switched off/);

  for (const [claim, kind] of [['pass', 'observation'], ['fail', 'concern']]) {
    const result = await analyzeEmail(Buffer.from(`Authentication-Results: receiver.example; dkim=${claim} header.d=example.com\r\n\r\nHello`), { directory, network });
    assert.equal(result.kind, 'analyzed');
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.ok(result.findings.some(finding => finding.code === 'reported_authentication' && finding.kind === kind));
    assert.equal(result.routing.kind, claim === 'fail' ? 'assessment_required' : 'no_concerns_detected');
  }

  const limited = await analyzeEmail(Buffer.from('Subject: =?unknown-charset?B?AAAA?=\r\n\r\nHello'), { directory, network });
  assert.equal(limited.kind, 'analyzed');
  if (limited.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.equal(limited.routing.kind, 'assessment_required');
  assert.match(formatAnalysis(limited), /Some checks could not finish/);
  assert.equal(fetch.mock.callCount(), 0);
});
