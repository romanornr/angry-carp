import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { loadBrandDirectory } from '../node/load-brand-directory.ts';
import { analyzeEmail } from './analyze-email.ts';
import { analysisForModel, assessmentEvidence } from './analysis-output.ts';

const directory = await loadBrandDirectory();

test('embedded directory references trigger assessment with completed lookups and attributed evidence', async (t) => {
  const healthy = fixtureFetch([]);
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    if (String(input) === 'https://data.iana.org/rdap/dns.json') {
      return Response.json({ services: [[['com', 'net'], ['https://registry.example/']]] });
    }

    return healthy(input);
  });

  for (const [host, expected] of [
    ['paypal.com.attacker.net', 'assessment_required'],
    ['paypal-com.attacker.net', 'assessment_required'],
    ['paypal.zendesk.com', 'no_concerns_detected'],
    ['mail.paypal.com', 'no_concerns_detected'],
  ]) {
    const message = `From: PayPal <sender@example.com>\r\n\r\nhttps://${host}/login`;
    const result = await analyzeEmail(new TextEncoder().encode(message), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.equal(result.routing.kind, expected, host);

    if (result.routing.kind !== 'assessment_required') {
      assert.deepEqual(result.findings, []);
      continue;
    }
    assert.deepEqual(result.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
    const finding = result.findings.find(({ code }) => code === 'domain_resemblance');
    assert.ok(finding);
    assert.match(finding.text, /reference domain embedded in the hostname.*Reference source: directory_candidate/);
    const comparison = result.comparisons.find(({ id }) => finding.evidenceIds.includes(id));
    assert.equal(comparison?.referenceSource, 'directory_candidate');
    const projection = analysisForModel(result);
    if (projection.kind !== 'analyzed') assert.fail('Expected model projection');
    const disclosed = projection.comparisons.find(({ id }) => id === comparison?.id);
    assert.partialDeepStrictEqual(disclosed, { relationship: 'different_domain',
      resemblance: [{ kind: 'registrable_domain_embedded', text: host.slice(0, -'.attacker.net'.length), utf16Index: 0 }] });
    assert.ok(assessmentEvidence(result).some(({ text }) => text === finding.text));
    assert.ok(result.reportingCandidates.some(({ resource }) => resource.kind === 'domain' && resource.name === 'attacker.net'));
  }
});
const bytes = new TextEncoder().encode(`From: Bifrost Wallet <sender@songbirdsoftware.ltd>\r
Return-Path: <private@send.songbirdsoftware.ltd>\r
Received: from a9.smtp-out.amazonses.com (a9.smtp-out.amazonses.com [54.240.9.67]) by mx.example; Tue, 22 Sep 2026 10:00:00 +0000\r
Authentication-Results: mx.example; dkim=pass header.i=@songbirdsoftware.ltd header.s=resend; spf=pass smtp.mailfrom=private@send.songbirdsoftware.ltd\r
Content-Type: text/html; charset=utf-8\r
\r
<img src="https://bifrostwallet.com/private-logo?token=secret" alt="Bifrost Wallet"><a href="https://bifrostwalletapps.download/private?token=secret">Download</a>\r
<blockquote><a href="https://quoted.attacker.com/">quoted warning</a></blockquote>
<div class="history gmail_quote"><a href="https://gmail-quoted.attacker.com/">quoted link</a><img src="https://gmail-quoted.attacker.com/logo" alt="Quoted Brand"></div>`);

function fixtureFetch(calls: string[]) {
  return async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url.href);

    if (url.hostname === 'cloudflare-dns.com') {
      const name = url.searchParams.get('name');
      const type = url.searchParams.get('type');
      const types: Record<string, number> = { A: 1, AAAA: 28, NS: 2, MX: 15, TXT: 16 };
      const answers: { name: string | null; type: number; TTL: number; data: string }[] = [];
      if (type === 'NS') answers.push({ name, type: 2, TTL: 60, data: 'dan.ns.cloudflare.com.' });
      if (type === 'A') answers.push({ name, type: 1, TTL: 60, data: '188.114.96.0' });

      if (name === 'send.songbirdsoftware.ltd') {
        if (type === 'MX') answers.push({ name, type: 15, TTL: 60, data: '10 feedback-smtp.us-east-1.amazonses.com.' });
        if (type === 'TXT') answers.push({ name, type: 16, TTL: 60, data: '"v=spf1 include:amazonses.com ~all"' });
      }
      return Response.json({ Status: 0, TC: false, Question: [{ name, type: types[type ?? ''] }], Answer: answers });
    }

    if (url.hostname === 'data.iana.org') {
      if (url.pathname.endsWith('dns.json')) return Response.json({ services: [[['com', 'ltd', 'download'], ['https://registry.example/']]] }, { headers: { 'cache-control': 'max-age=60', date: new Date().toUTCString() } });
      return Response.json({ services: [[['188.114.96.0/24'], ['https://registry.example/']]] });
    }
    assert.equal(url.hostname, 'registry.example', 'candidate sites must never be fetched');
    if (url.pathname.startsWith('/domain/')) return Response.json({ objectClassName: 'domain', ldhName: url.pathname.slice(8),
      entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'Example registrar']]],
        entities: [{ roles: ['abuse'], vcardArray: ['vcard', [['email', {}, 'text', 'abuse@registrar.example']]] }] }] });

    return Response.json({ objectClassName: 'ip network', startAddress: '188.114.96.0', endAddress: '188.114.96.255', ipVersion: 'v4', name: 'CLOUDFLARENET' });
  };
}

test('one analysis retains image/action findings, qualified recipients and every lookup outcome', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));
  const extraActions = new TextEncoder().encode('<a href="https://first.example.com/">one</a><a href="https://second.example.com/">two</a><a href="https://third.example.com/">three</a>');
  const result = await analyzeEmail(Buffer.concat([bytes, extraActions]), { network: { dns: true, rdap: true, ipRdap: true }, directory, referenceDomains: ['bifrostwallet.com'] });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  assert.ok(result.findings.some(({ code }) => code === 'image_action_domain_difference'));
  assert.ok(result.comparisons.some(({ referenceSource, result }) => referenceSource === 'operator'
    && result.kind === 'compared' && result.relationship === 'different_domain'
    && result.resemblance.some((match) => match.kind === 'label_contained' && match.form === 'literal')));
  assert.deepEqual([...new Set(result.reportingCandidates.map(({ provider }) => provider))], ['Example registrar', 'cloudflare', 'amazon-ses', 'resend']);
  assert.equal(result.reportingCandidates.find(({ provider }) => provider === 'cloudflare')?.serviceRole, 'dns');
  assert.match(result.reportingCandidates.find(({ provider }) => provider === 'resend')?.limitation ?? '', /not proof/);
  assert.equal(result.ipRdap.length, 1);
  assert.equal(result.ipRdap[0].result.kind, 'found');
  assert.equal(calls.some((url) => url.includes('quoted.attacker.com')), false);
  assert.equal(result.observations.hosts.filter(({ host, context }) => host === 'gmail-quoted.attacker.com' && context === 'marked_quote').length, 2);
  const quotedName = result.observations.names.find(({ value }) => value === 'Quoted Brand');
  assert.equal(quotedName?.context, 'marked_quote');
  assert.equal(result.directory.some(({ sourceIds }) => quotedName && sourceIds.includes(quotedName.sourceId)), false);
  assert.equal(new Set(calls.filter((url) => url.includes('dns-query'))).size, result.dns.filter(({ result }) => result.kind === 'answered').length);
  assert.ok(calls.length <= result.limits.httpRequests);
  assert.equal(calls.filter((url) => url === 'https://data.iana.org/rdap/dns.json').length, 1);
  assert.equal(result.textReuse.kind, 'skipped');
  assert.equal(result.message.verification, 'not_performed');
});

test('partial lookup failures preserve local findings and do not manufacture a Resend lead', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('private response detail'); });
  const result = await analyzeEmail(bytes, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  assert.ok(result.findings.some(({ code }) => code === 'image_action_domain_difference'));
  assert.equal(result.reportingCandidates.some(({ provider }) => provider === 'resend'), false);
  assert.ok(result.dns.every(({ result }) => result.kind === 'unavailable' || result.kind === 'skipped'));
  assert.doesNotMatch(JSON.stringify(result), /private response detail/);
});

test('a deferred registration gets one retry within the shared budget; permanent failures stop', async (t) => {
  const message = new TextEncoder().encode('From: sender@example.com\r\nContent-Type: text/html\r\n\r\n'
    + '<a href="https://first.com/">one</a><a href="https://second.com/">two</a><a href="https://deferred.com/">three</a>');

  for (const failure of ['reset_once', 'reset_always', 'rate_limit', 'invalid_json', 'cancel']) {
    const calls: string[] = [];
    const healthy = fixtureFetch(calls);
    const controller = new AbortController();
    let attempts = 0;
    const mock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      if (String(input) === 'https://registry.example/domain/deferred.com') {
        attempts++;
        if (failure === 'cancel') { calls.push(String(input)); controller.abort(); throw controller.signal.reason; }

        if (failure === 'reset_always' || (failure === 'reset_once' && attempts === 1)) {
          calls.push(String(input));
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('private transport detail'), { code: 'ECONNRESET' }) });
        }
        if (failure === 'rate_limit') { calls.push(String(input)); return new Response(null, { status: 429 }); }
        if (failure === 'invalid_json') { calls.push(String(input)); return new Response('invalid'); }
      }

      return healthy(input);
    });
    const result = await analyzeEmail(message, { network: { dns: true, rdap: true, ipRdap: true }, directory, signal: controller.signal });
    assert.equal(result.kind, 'analyzed');
    if (result.kind !== 'analyzed') return;
    const deferred = result.rdap.find(({ domain }) => domain === 'deferred.com');
    if (failure === 'reset_once') assert.equal(deferred?.result.kind, 'found');
    else if (failure === 'rate_limit') assert.equal(deferred?.result.kind, 'http_error');
    else assert.equal(deferred?.result.kind, 'unavailable');
    if (failure.startsWith('reset')) assert.equal(attempts, 2);
    else assert.equal(attempts, 1);
    assert.equal(result.retries.find(({ checkId }) => checkId === deferred?.id)?.previousResult.kind, 'skipped');
    assert.ok(calls.filter((url) => url.includes('/domain/')).length <= 6);
    assert.ok(calls.length <= result.limits.httpRequests);
    assert.doesNotMatch(JSON.stringify(result), /private transport detail/);

    if (failure === 'cancel') {
      assert.ok(result.ipRdap.every(({ result }) => result.kind === 'skipped' && result.reason === 'cancelled'));
      assert.equal(calls.some((url) => url.includes('/ip/') || url.includes('ipv4.json')), false);
    }
    mock.mock.restore();
  }
});

test('cancellation reaches an in-flight request and prevents later dispatch', async (t) => {
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_input: unknown, init: RequestInit) => {
    calls++;
    controller.abort();
    init.signal?.throwIfAborted();

    return Response.json({});
  });
  const result = await analyzeEmail(bytes, { network: { dns: true, rdap: true, ipRdap: true }, directory, signal: controller.signal });
  assert.equal(result.kind, 'analyzed');
  assert.equal(calls, 1);
  if (result.kind !== 'analyzed') return;
  assert.ok(result.dns.some(({ result }) => result.kind === 'unavailable' && result.reason === 'cancelled'));
  assert.ok(result.rdap.every(({ result }) => result.kind === 'skipped'));
});

test('invalid authentication identities cannot select a truncated DNS target', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));
  const invalid = new TextEncoder().encode('Authentication-Results: mx.example; spf=pass smtp.mailfrom="example.com/private"\r\n' +
    'DKIM-Signature: d=example.com/private; s=test\r\nContent-Type: text/plain\r\n\r\nNo links.');
  const result = await analyzeEmail(invalid, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(result.kind, 'analyzed');
  assert.equal(calls.length, 0);
  if (result.kind === 'analyzed') assert.ok(result.coverage.some(({ reason }) => reason === 'invalid_authentication_identity'));
});

test('a reported DKIM failure does not suppress a qualified Resend investigation lead', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const input = new TextEncoder().encode(new TextDecoder().decode(bytes).replace('dkim=pass', 'dkim=fail'));
  const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  assert.ok(result.findings.some(({ text }) => text.startsWith('DKIM=fail')));
  assert.equal(result.reportingCandidates.find(({ provider }) => provider === 'resend')?.basis, 'reported_lead');
});

test('HTML actions precede ambiguous text links without changing occurrence order or mail reservations', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const message = 'From: sender@songbirdsoftware.ltd\r\nReturn-Path: <sender@send.songbirdsoftware.ltd>\r\n' +
    'Content-Type: multipart/alternative; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\n' +
    'https://bifrostwallet.com/logo.png\nhttps://bifrostwalletapps.download/setup\r\n' +
    '--b\r\nContent-Type: text/html\r\n\r\n<img src="https://bifrostwallet.com/logo.png">' +
    '<a href="https://bifrostwalletapps.download/setup">Download</a>' +
    '<a href="https://bifrostwallet.com/logo.png">Also an action</a>\r\n--b--\r\n';
  const result = await analyzeEmail(new TextEncoder().encode(message), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  assert.deepEqual(result.observations.hosts.slice(0, 5).map(({ role }) => role),
    ['text-reference', 'text-reference', 'image', 'action', 'action']);
  assert.equal(result.dns[0].query.name, 'bifrostwalletapps.download');
  assert.equal(result.rdap[0].domain, 'bifrostwalletapps.download');
  assert.deepEqual(result.dns.filter(({ query }) => query.name === 'send.songbirdsoftware.ltd').map(({ query, result }) =>
    [query.type, result.kind]), [['MX', 'answered'], ['TXT', 'answered']]);
});

test('plaintext-only links still receive bounded web-host lookups', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));
  const result = await analyzeEmail(new TextEncoder().encode('Content-Type: text/plain\r\n\r\nhttps://download.example.com/setup'), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  assert.equal(result.observations.hosts[0].role, 'text-reference');
  assert.deepEqual(result.dns.map(({ query }) => query.type), ['A', 'AAAA', 'NS']);
  assert.equal(result.rdap[0].result.kind, 'found');
  assert.ok(calls.length <= result.limits.httpRequests);
});

test('completed ordinary checks do not turn authentication passes or registrar contacts into concerns', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const text = 'From: sender@example.com\r\nAuthentication-Results: mx.example; dkim=pass header.d=example.com\r\n\r\nMeeting at noon.';
  const result = await analyzeEmail(new TextEncoder().encode(text), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  assert.deepEqual(result.routing, { kind: 'no_concerns_detected' });
  assert.equal(result.reportingCandidates.length, 0);
  assert.equal(result.retries.length, 0);
  assert.equal(result.rdap[0].result.kind, 'found');
});

test('malformed lookup JSON remains an explicit gap without retrying or disclosing its body', async (t) => {
  const healthy = fixtureFetch([]);
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    if (String(input).includes('type=MX')) {
      attempts++;
      return new Response('private-response-marker', { status: 200 });
    }

    return healthy(input);
  });
  const result = await analyzeEmail(new TextEncoder().encode('From: sender@example.com\r\n\r\nMeeting at noon.'), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  const response = result.dns.find(({ query }) => query.type === 'MX')?.result;
  assert.equal(response?.kind, 'unavailable');
  if (response?.kind === 'unavailable') assert.equal(response.reason, 'invalid_response');
  assert.equal(attempts, 1);
  assert.equal(result.routing.kind, 'assessment_required');
  assert.doesNotMatch(JSON.stringify(result), /private-response-marker/);
});

test('transient lookup retries reuse successes; persistent failures and 429 require assessment', async (t) => {
  const text = new TextEncoder().encode('From: sender@example.com\r\n\r\nMeeting at noon.');

  for (const status of [503, 429]) {
    const counts = new Map<string, number>();
    const healthy = fixtureFetch([]);
    const mock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      const url = String(input);
      counts.set(url, (counts.get(url) ?? 0) + 1);
      if (url.includes('type=MX')) return new Response(null, { status });
      return healthy(input);
    });
    const result = await analyzeEmail(text, { network: { dns: true, rdap: true, ipRdap: true }, directory });
    assert.equal(result.kind, 'analyzed');
    if (result.kind !== 'analyzed') return;
    assert.equal(result.routing.kind, 'assessment_required');
    assert.equal([...counts].find(([url]) => url.includes('type=MX'))?.[1], status === 429 ? 1 : 2);
    assert.equal([...counts].find(([url]) => url.includes('type=TXT'))?.[1], 1);
    mock.mock.restore();
  }

  const healthy = fixtureFetch([]);
  let mxAttempts = 0;
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    if (String(input).includes('type=MX') && ++mxAttempts === 1) return new Response(null, { status: 503 });
    return healthy(input);
  });
  const recovered = await analyzeEmail(text, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(recovered.kind, 'analyzed');
  if (recovered.kind !== 'analyzed') return;
  assert.deepEqual(recovered.routing, { kind: 'no_concerns_detected' });
  assert.equal(recovered.retries.length, 1);
  assert.equal(recovered.retries[0].previousResult.kind, 'http_error');
});

test('borrowed images retain contacts without promotion; supplied resource evidence can justify an image investigation', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));
  const result = await analyzeEmail(bytes, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  const registrations = result.reportingCandidates.filter(({ serviceRole }) => serviceRole === 'registrar');
  assert.deepEqual(registrations.map(({ resource }) => resource.kind === 'domain' && resource.name).sort(),
    ['bifrostwalletapps.download']);
  assert.equal(result.rdap.find(({ domain }) => domain === 'bifrostwallet.com')?.result.kind, 'found');

  for (const candidate of registrations) {
    assert.equal(candidate.resource.kind, 'domain');
    if (candidate.resource.kind === 'domain') assert.ok(candidate.resource.subjectIds.length);
  }

  const sourceNotes = [{ url: 'https://support.example.com/advisory', retrievedAt: '2026-09-22T00:00:00Z', displayedDate: null,
    claim: 'Synthetic advisory identifies abuse at this image host.', providedBy: 'operator', sourceAuthority: 'claimed_official',
    relation: 'supports_concern', subjectHosts: ['bifrostwallet.com', 'send.songbirdsoftware.ltd'], messageDateApplicability: 'unknown' }];
  const supported = await analyzeEmail(bytes, { network: { dns: true, rdap: true, ipRdap: true }, directory, sourceNotes });
  assert.equal(supported.kind, 'analyzed');
  if (supported.kind !== 'analyzed') return;
  assert.ok(supported.reportingCandidates.some(({ resource, evidenceIds }) =>
    resource.kind === 'domain' && resource.name === 'bifrostwallet.com' && evidenceIds.includes('note0')));
  assert.ok(supported.reportingCandidates.some(({ resource, evidenceIds }) =>
    resource.kind === 'domain' && resource.name === 'songbirdsoftware.ltd' && evidenceIds.includes('note0')));
  assert.equal(supported.sourceNotes[0].acquisition, 'caller_supplied_note');
  assert.equal(supported.sourceNotes[0].verification, 'not_performed');
  assert.equal(calls.some((url) => url.includes('support.example.com')), false);
  const invalid = await analyzeEmail(bytes, { network: { dns: true, rdap: true, ipRdap: true }, directory, sourceNotes: [{ ...sourceNotes[0], retrievedAt: 'yesterday' }] });
  assert.equal(invalid.kind, 'input_failure');
});

test('a plaintext-only lookalike yields a resource-specific registrar candidate', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const input = new TextEncoder().encode('From: sender@example.com\r\n\r\nDownload https://bifrostwalletapps.download/setup');
  const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory, referenceDomains: ['bifrostwallet.com'] });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  assert.ok(result.reportingCandidates.some(({ resource }) => resource.kind === 'domain' && resource.name === 'bifrostwalletapps.download'));
});

test('forwarded and quoted targets remain separate but cannot route around assessment', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));

  for (const content of [
    'Content-Type: text/plain\r\n\r\n> Visit https://paypa1-alerts.com/login',
    'Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: message/rfc822\r\n\r\n' +
      'From: sender@paypa1-alerts.com\r\nContent-Type: text/plain\r\n\r\nVisit https://paypa1-alerts.com/login\r\n--b--\r\n',
  ]) {
    const result = await analyzeEmail(new TextEncoder().encode('From: forwarder@example.com\r\n' + content), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    assert.equal(result.kind, 'analyzed');
    if (result.kind !== 'analyzed') return;
    assert.equal(result.routing.kind, 'assessment_required');
    assert.ok(result.observations.hosts.some(({ context }) => context !== 'unmarked'));
    assert.equal(result.findings.filter(({ kind }) => kind === 'concern').length, 0);
  }

  assert.equal(calls.some((url) => url.includes('paypa1-alerts.com')), false);
});

test('data action links are material while inline image data is an expected omission', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const [body, expected] of [
    ['<a href="data:text/html;base64,SGVsbG8=">Open</a>', 'assessment_required'],
    ['<img src="data:image/png;base64,SGVsbG8=">', 'no_concerns_detected'],
  ]) {
    const result = await analyzeEmail(new TextEncoder().encode('From: sender@example.com\r\nContent-Type: text/html\r\n\r\n' + body), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    assert.equal(result.kind, 'analyzed');
    if (result.kind === 'analyzed') assert.equal(result.routing.kind, expected);
  }
});

test('a failed retry preserves partial DNS evidence and its qualified investigation lead', async (t) => {
  for (const failure of ['http_error', 'SERVFAIL']) {
    const healthy = fixtureFetch([]);
    let attempts = 0;
    const mock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      const url = String(input);

      if (url.includes('name=send.songbirdsoftware.ltd') && url.includes('type=TXT')) {
        if (++attempts === 2) {
          if (failure === 'http_error') return new Response(null, { status: 503 });
          return Response.json({ Status: 2, TC: false, Question: [{ name: 'send.songbirdsoftware.ltd', type: 16 }], Answer: [] });
        }
        return Response.json({ Status: 0, TC: true, Question: [{ name: 'send.songbirdsoftware.ltd', type: 16 }],
          Answer: [{ name: 'send.songbirdsoftware.ltd', type: 16, TTL: 60, data: '"v=spf1 include:amazonses.com -all"' }] });
      }

      return healthy(input);
    });
    const result = await analyzeEmail(bytes, { network: { dns: true, rdap: true, ipRdap: true }, directory });
    assert.equal(result.kind, 'analyzed');
    if (result.kind !== 'analyzed') return;
    const txt = result.dns.find(({ query }) => query.name === 'send.songbirdsoftware.ltd' && query.type === 'TXT');
    assert.equal(txt?.result.kind, 'answered');
    const retry = result.retries.find(({ checkId }) => checkId === txt?.id)?.retryResult;
    if (failure === 'http_error') assert.equal(retry?.kind, 'http_error');
    else {
      assert.equal(retry?.kind, 'answered');
      if (retry?.kind === 'answered') assert.equal(retry.rcode, 'SERVFAIL');
    }
    assert.ok(result.reportingCandidates.some(({ provider }) => provider === 'resend'));
    assert.equal(result.routing.kind, 'assessment_required');
    mock.mock.restore();
  }
});

test('typo matches require operator references to create concerns and reporting leads', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const [reference, observed, brand, kind] of [
    ['coinbase.com', 'coinbsae.com', 'Coinbase', 'character_swap'],
    ['microsoft.com', 'imcrosoft.com', 'Microsoft', 'character_swap'],
    ['coinbase.com', 'xn--oinbase-txa.com', 'Coinbase', 'folded_label'],
    ['paypal.com', 'xn--pypal-gra.com', 'PayPal', 'folded_label'],
  ]) {
    for (const source of ['operator', 'directory_candidate', 'message_image']) {
      let name = 'Sender';
      let html = '';
      if (source === 'directory_candidate') name = brand;
      if (source === 'message_image') html = `<img src="https://${reference}/logo.png">`;
      const bytes = new TextEncoder().encode(`From: ${name} <sender@${observed}>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`);
      const result = await analyzeEmail(bytes, { network: { dns: true, rdap: true, ipRdap: true }, directory, referenceDomains: source === 'operator' ? [reference] : [] });
      if (result.kind !== 'analyzed') assert.fail('Expected analysis');
      const comparison = result.comparisons.find((entry) => entry.referenceSource === source);
      assert.ok(comparison);
      if (comparison.result.kind !== 'compared' || comparison.result.relationship !== 'different_domain') assert.fail('Expected different domains');
      assert.equal(comparison.result.resemblance[0]?.kind, kind, `${source}: ${observed} / ${reference}`);
      const finding = result.findings.find(({ evidenceIds }) => evidenceIds.includes(comparison.id));
      assert.ok(finding);
      assert.match(finding.text, /This does not establish ownership or deception/);
      assert.ok(assessmentEvidence(result).some(({ text }) => text === finding.text));

      if (source === 'operator') {
        assert.equal(finding.kind, 'concern');
        assert.deepEqual(result.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
        assert.equal(result.reportingCandidates[0]?.provider, 'Example registrar');
      } else {
        assert.equal(finding.kind, 'observation');
        assert.match(finding.text, /informational because the reference was selected using message evidence/);
        assert.deepEqual(result.routing, { kind: 'no_concerns_detected' });
        assert.deepEqual(result.reportingCandidates, []);
      }
    }
  }
});

test('reporting leads use concerns beyond the recorded finding limit', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const claims = Array.from({ length: 128 }, () => 'spf=pass').join('; ');
  const message = new TextEncoder().encode([
    'From: sender@example.com',
    'Received: from a9.smtp-out.amazonses.com by mx.example',
    `Authentication-Results: mx.example; ${claims}`,
    'Authentication-Results: mx.example; spf=fail',
    'Content-Type: text/plain',
    '',
    'Synthetic message.',
  ].join('\r\n'));
  const result = await analyzeEmail(message, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') return;
  assert.equal(result.findings.length, 128);
  assert.deepEqual([...new Set(result.findings.map(({ kind }) => kind))], ['observation']);
  assert.deepEqual(result.reportingCandidates.map(({ provider }) => provider), ['amazon-ses']);
  assert.deepEqual(result.coverage.slice(-2).map(({ reason }) => reason), [
    'registrar_contact_without_resource_concern', 'finding_limit:1',
  ]);
});

test('mixed-script findings request assessment without references or reporting attribution', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  // Use the real directory with an unrelated sender, so no target brand is selected.
  const result = await analyzeEmail(new TextEncoder().encode(
    'From: sender@example.com\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<a href="https://pаypäl.com/login">Open</a>'), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.comparisons, []);
  const host = result.observations.hosts.find(({ role }) => role === 'action');
  assert.ok(host);
  const finding = result.findings.find(({ code }) => code === 'mixed_script_label');
  assert.partialDeepStrictEqual(finding, { kind: 'concern', evidenceIds: [host.id] });
  assert.match(finding?.text ?? '', /pаypäl.*does not establish impersonation/);
  assert.deepEqual(result.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
  assert.deepEqual(result.reportingCandidates, []);
  assert.ok(assessmentEvidence(result).some(({ text }) => text === finding?.text));
});

test('script inspection preserves label boundaries and legitimate writing systems', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const [host, expected] of [
    ['pаypäl.example.com', 'assessment_required'],
    ['café.пример.com', 'no_concerns_detected'],
    ['ひらカナー.com', 'no_concerns_detected'],
    ['a東京.com', 'no_concerns_detected'],
    ['𓀀𓀁.com', 'no_concerns_detected'],
  ]) {
    const result = await analyzeEmail(new TextEncoder().encode(
      `Content-Type: text/html; charset=utf-8\r\n\r\n<a href="https://${host}/">Open</a>`), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.equal(result.routing.kind, expected, host);
    assert.deepEqual(result.findings.filter(({ code }) => code === 'mixed_script_label').map(({ kind }) => kind),
      expected === 'assessment_required' ? ['concern'] : [], host);
  }
});

test('mixed-script image, quote, and embedded-message findings remain informational', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));

  for (const content of [
    'Content-Type: text/html; charset=utf-8\r\n\r\n<img src="https://pаypäl.com/logo.png">',
    'Content-Type: text/html; charset=utf-8\r\n\r\n<blockquote><a href="https://pаypäl.com/">Warning</a></blockquote>',
    'Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: message/rfc822\r\n\r\n' +
      'From: sender@xn--pypl-noa571c.com\r\nContent-Type: text/plain\r\n\r\nExample\r\n--b--\r\n',
  ]) {
    const result = await analyzeEmail(new TextEncoder().encode(content), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.deepEqual(result.findings.filter(({ code }) => code === 'mixed_script_label').map(({ kind }) => kind), ['observation']);
    assert.deepEqual(result.reportingCandidates, []);
  }
});

test('script inspection survives exhausted comparisons and findings retain host provenance', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const references = Array.from({ length: 16 }, (_, i) => `reference${i}.com`);
  const html = ['one.com', 'two.com', 'pаypäl.com'].map((host) => `<a href="https://${host}/">Open</a>`).join('');
  const result = await analyzeEmail(new TextEncoder().encode(`Content-Type: text/html; charset=utf-8\r\n\r\n${html}`),
    { network: { dns: true, rdap: true, ipRdap: true }, directory, referenceDomains: references });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.equal(result.comparisons.length, 32);
  const host = result.observations.hosts.find(({ host }) => host.startsWith('xn--'));
  assert.ok(host);
  assert.equal(result.comparisons.some(({ sourceIds }) => sourceIds.includes(host.id)), false);
  assert.partialDeepStrictEqual(result.findings.find(({ code }) => code === 'mixed_script_label'),
    { kind: 'concern', evidenceIds: [host.id] });
  assert.equal(result.routing.kind, 'assessment_required');
});

test('mixed-script concerns are independent of folded-match reference policy', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const source of ['operator', 'directory_candidate', 'message_image']) {
    let name = 'Sender';
    let html = '';
    if (source === 'directory_candidate') name = 'PayPal';
    if (source === 'message_image') html = '<img src="https://paypal.com/logo.png">';
    const input = new TextEncoder().encode(
      `From: ${name} <sender@xn--pypl-noa571c.com>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`);
    const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory, referenceDomains: source === 'operator' ? ['paypal.com'] : [] });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    const comparison = result.comparisons.find(({ referenceSource }) => referenceSource === source);
    assert.ok(comparison);
    if (comparison.result.kind !== 'compared' || comparison.result.relationship !== 'different_domain') assert.fail('Expected different domains');
    assert.deepEqual(comparison.result.resemblance, [{ kind: 'folded_label' }]);
    assert.equal(result.findings.find(({ code }) => code === 'mixed_script_label')?.kind, 'concern');
    assert.equal(result.findings.find(({ evidenceIds }) => evidenceIds.includes(comparison.id))?.kind,
      source === 'operator' ? 'concern' : 'observation');
    assert.deepEqual(result.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
    assert.deepEqual(result.reportingCandidates.map(({ provider }) => provider), source === 'operator' ? ['Example registrar'] : []);
  }
});

test('decoded Unicode concealment requires assessment even when every lookup succeeds', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const subject = Buffer.from('Goog\u034fle account ' + '\u180e'.repeat(1200)).toString('base64');
  const input = new TextEncoder().encode(`From: sender@example.com\r\nSubject: =?UTF-8?B?${subject}?=\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nReview ${'\u180e'.repeat(2000)} account`);
  const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
  assert.ok(result.findings.some(({ code }) => code === 'invisible_character_stuffing'));
  assert.ok(result.findings.some(({ code }) => code === 'invisible_ascii_word'));
  assert.doesNotMatch(JSON.stringify(analysisForModel(result)), /Goog|\u180e|\u034f/);
});

test('SAML profile and recipient lookalike are recorded without fetching or disclosing the link', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));
  const input = new TextEncoder().encode('From: sender@example.com\r\nTo: synthetic@gmail.com\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nhttps://goog\u034fle.com/accounts/samlredirect?sso_profile=private-test-profile&login_hint=synthetic%40gmaiI.com');
  const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
  assert.ok(result.findings.some(({ code }) => code === 'google_saml_profile_redirect'));
  assert.ok(result.findings.some(({ code }) => code === 'login_hint_recipient_lookalike'));
  assert.ok(result.findings.some(({ code }) => code === 'invisible_url_authority'));
  assert.equal(calls.some((url) => url.includes('samlredirect') || url.includes('private-test-profile') || url.includes('gmaii.com')), false);
  assert.doesNotMatch(JSON.stringify(analysisForModel(result)), /private-test-profile|synthetic|login_hint=|sso_profile=/);
  assert.equal(result.reportingCandidates.some(({ resource }) => resource.kind === 'domain' && ['google.com', 'gmaii.com'].includes(resource.name)), false);
});

test('ordinary SSO is a note without treating legitimate multilingual text as concealment', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const body = 'می\u200cروم ' + '👩\u200d💻 '.repeat(1100) + '\nhttps://google.com/accounts/samlredirect?sso_profile=example-profile&login_hint=synthetic%40gmail.com';
  const input = new TextEncoder().encode(`From: sender@example.com\r\nTo: synthetic@gmail.com\r\nSubject: =?UTF-8?Q?Caf=C3=A9?=\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}`);
  const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.routing, { kind: 'no_concerns_detected' });
  assert.deepEqual(result.findings.map(({ code, kind }) => ({ code, kind })), [{ code: 'google_saml_profile_redirect', kind: 'observation' }]);
  assert.equal(result.message.messages[0].subjects[0].text, 'Café');
});

test('partial subjects retain reliable concealment evidence without joining across bad words', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const bad of ['=?x-unknown?Q?bad?=', '=?UTF-8?B?%%%?=', '=?UTF-8?Q?=ZZ?=']) {
    const result = await analyzeEmail(Buffer.from(`Subject: =?UTF-8?Q?Goog=CD=8Fle?= ${bad}\r\n\r\nNews`), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.equal(result.message.messages[0].subjects[0].text, 'Goog\u034fle \uFFFD');
    assert.equal(result.findings.find(({ code }) => code === 'invisible_ascii_word')?.kind, 'concern');
    assert.ok(result.coverage.some(({ reason }) => reason === 'subject_decoding_incomplete'));

    const separated = await analyzeEmail(Buffer.from(`Subject: =?UTF-8?Q?a=CD=8F?=${bad}=?UTF-8?Q?b?=\r\n\r\nNews`), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (separated.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.equal(separated.message.messages[0].subjects[0].text, 'a\u034f\uFFFDb');
    assert.equal(separated.observations.text[0].unicode.asciiWordInterruptions, 0);
    assert.partialDeepStrictEqual(separated.routing, { kind: 'assessment_required', reason: 'incomplete_checks' });
  }

  const split = await analyzeEmail(Buffer.from('Subject: =?UTF-8?B?R29vZ80=?= =?UTF-8?B?j2xl?=\r\n\r\nNews'), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (split.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.equal(split.message.messages[0].subjects[0].text, 'Goog\u034fle');
  assert.equal(split.coverage.some(({ reason }) => reason.startsWith('subject_decoding_')), false);
});

test('recipient failures affect applicable comparisons without hiding sender failures', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const [headers, body, expected] of [
    ['To: <broken', 'News', 'no_concerns_detected'],
    ['From: <broken', 'News', 'assessment_required'],
    ['To: <broken', 'https://google.com/?login_hint=reader%40example.com', 'assessment_required'],
    ['To: <broken\r\nDelivered-To: reader@gmail.com', 'https://google.com/?login_hint=reader%40gmaiI.com', 'assessment_required'],
  ]) {
    const result = await analyzeEmail(Buffer.from(`${headers}\r\n\r\n${body}`), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.equal(result.routing.kind, expected);

    if (headers.includes('Delivered-To')) {
      assert.equal(result.findings[0]?.code, 'login_hint_recipient_lookalike');
      assert.ok(result.coverage.some(({ reason }) => reason === 'recipient_comparison_incomplete'));
    }
    else if (body.includes('login_hint')) assert.ok(result.coverage.some(({ reason }) => reason === 'recipient_comparison_unavailable'));
    else assert.ok(result.coverage.some(({ reason }) => reason === (headers.startsWith('To:') ? 'recipient_address_unparsed' : 'invalid_address')));
  }
});

test('soft hyphens alone remain observations while stuffing and mixed runs require review', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const [body, expected, code] of [
    ['hy\u00adphen', 'no_concerns_detected', 'soft_hyphen_word'],
    ['a\u00ad\u034fb', 'assessment_required', 'invisible_ascii_word'],
    ['a' + '\u00ad'.repeat(100) + 'b', 'assessment_required', 'invisible_character_stuffing'],
  ]) {
    const result = await analyzeEmail(Buffer.from(`Content-Type: text/plain; charset=utf-8\r\n\r\n${body}`), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.equal(result.routing.kind, expected);
    assert.equal(result.findings[0]?.code, code);
  }
});

test('trusted authorization links alone remain notes without leaking parameters or adding reporting leads', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));

  for (const [link, code] of [
    ['https://google.com/accounts/samlredirect?sso_profile=&sso_profile=private-profile', 'google_saml_profile_redirect'],
    ['https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=private-client&scope=Mail.Read%20offline_access', 'microsoft_oauth_authorization'],
  ]) {
    const input = Buffer.from(`From: sender@example.com\r\n\r\n${link}\n${link}`);
    const first = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
    const second = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (first.kind !== 'analyzed' || second.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.deepEqual(first.routing, { kind: 'no_concerns_detected' });
    assert.deepEqual(first.findings.filter(finding => finding.code === code).map(({ kind }) => kind), ['observation', 'observation']);
    assert.deepEqual(first.observations, second.observations);
    assert.deepEqual(first.findings, second.findings);
    assert.deepEqual(first.reportingCandidates, []);
    assert.doesNotMatch(JSON.stringify(analysisForModel(first)), /private-profile|private-client|sso_profile=|client_id=/);

    const concealed = await analyzeEmail(Buffer.from(`From: sender@example.com\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${'\u180e'.repeat(120)}\n${link}`), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (concealed.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.deepEqual(concealed.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
    assert.deepEqual(concealed.findings.filter(({ kind }) => kind === 'concern').map(({ code }) => code),
      ['invisible_character_stuffing']);
    assert.equal(concealed.findings.find(finding => finding.code === code)?.kind, 'observation');
  }

  assert.equal(calls.some(url => url.includes('/authorize') || url.includes('/samlredirect')), false);
});

test('quoted and embedded authorization links do not require current-recipient comparison', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const link = 'https://login.microsoftonline.com/common/oauth2/authorize?login_hint=reader%40example.com';

  for (const content of [
    `Content-Type: text/plain\r\n\r\n> ${link}`,
    `Content-Type: text/html\r\n\r\n<blockquote><a href="${link}">Example</a></blockquote>`,
    `Content-Type: message/rfc822\r\n\r\nSubject: Example\r\n\r\n${link}`,
  ]) {
    const result = await analyzeEmail(Buffer.from(content), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.deepEqual(result.findings.map(({ code, kind }) => ({ code, kind })),
      [{ code: 'microsoft_oauth_authorization', kind: 'observation' }]);
    assert.equal(result.coverage.some(({ reason }) => reason.startsWith('recipient_comparison_')), false);

    // Existing skipped-lookup policy still makes quoted and embedded hosts incomplete checks.
    assert.partialDeepStrictEqual(result.routing, { kind: 'assessment_required', reason: 'incomplete_checks' });
  }
});

test('raw UTF-8, folded encoded subjects, and HTML links retain independent concealment evidence', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const subject of ['Goog\u034fle', '=?UTF-8?Q?Goog=CD=8F?=\r\n =?UTF-8?Q?le?=']) {
    const input = new TextEncoder().encode(`From: sender@example.com\r\nTo: synthetic@gmail.com\r\nSubject: ${subject}\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<a href="https://google.com/accounts/samlredirect?sso_profile=example-profile&amp;login_hint=synthetic%40gmaiI.com">Review</a>`);
    const first = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
    const second = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (first.kind !== 'analyzed' || second.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.deepEqual(first.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
    assert.equal(first.message.messages[0].subjects[0].text, 'Goog\u034fle');
    assert.deepEqual(first.findings.map(({ code }) => code), ['invisible_ascii_word', 'google_saml_profile_redirect', 'login_hint_recipient_lookalike']);
    assert.deepEqual(second.findings, first.findings);
    assert.deepEqual(second.observations, first.observations);
  }
});

test('unreadable subjects remain coverage gaps rather than clean scans', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const subject of ['=?UTF-8?B?!!!!?=', '=?unknown-charset?Q?hello?=', '=?UTF-8?Q?=FF?=']) {
    const result = await analyzeEmail(new TextEncoder().encode(`From: sender@example.com\r\nSubject: ${subject}\r\n\r\nOrdinary text`), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.partialDeepStrictEqual(result.routing, { kind: 'assessment_required', reason: 'incomplete_checks' });
    assert.ok(result.coverage.some(({ reason }) => reason.startsWith('subject_decoding_')));
  }
});

test('formatting thresholds distinguish isolated joiners from sustained padding', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const [length, expected] of [[99, 'no_concerns_detected'], [100, 'assessment_required']] satisfies [number, string][]) {
    const input = new TextEncoder().encode(`From: sender@example.com\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nReview ${'\u180e'.repeat(length)} account`);
    const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.equal(result.routing.kind, expected);
    if (length === 100) assert.equal(result.findings[0].code, 'invisible_character_stuffing');
  }
});

test('recipient and hint limits remain visible in routing', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const recipients = Array.from({ length: 33 }, (_, index) => `person${index}@gmail.com`).join(', ');
  const query = new URLSearchParams(Array.from({ length: 9 }, (): [string, string] => ['login_hint', 'synthetic@gmail.com']));
  const result = await analyzeEmail(new TextEncoder().encode(`From: sender@example.com\r\nTo: ${recipients}\r\n\r\nhttps://google.com/?${query.toString()}`), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.partialDeepStrictEqual(result.routing, { kind: 'assessment_required', reason: 'incomplete_checks' });
  assert.deepEqual(result.coverage.filter(({ reason }) => ['recipient_comparison_limit', 'login_hint_limit'].includes(reason)).map(({ reason }) => reason), ['recipient_comparison_limit', 'login_hint_limit']);
});

test('transfer-decoded bodies are scanned while oversized text remains an explicit gap', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const body = Buffer.from('Review ' + '\u180e'.repeat(2000) + ' account').toString('base64');
  const encoded = await analyzeEmail(new TextEncoder().encode(`From: sender@example.com\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}`), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (encoded.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(encoded.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
  assert.equal(encoded.observations.text[0].unicode.count, 2000);

  const oversized = await analyzeEmail(new TextEncoder().encode('From: sender@example.com\r\n\r\n' + 'a'.repeat(512 * 1024 + 1)), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (oversized.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.partialDeepStrictEqual(oversized.routing, { kind: 'assessment_required', reason: 'incomplete_checks' });
  assert.equal(oversized.message.parts[0].content.kind, 'unavailable');
});

test('delivery recipients and tolerant HTML URL spelling still produce local concerns', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const field of ['Delivered-To', 'X-Original-To']) {
    const input = new TextEncoder().encode(`From: sender@example.com\r\nTo: undisclosed-recipients:;\r\n${field}: synthetic@gmail.com\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<a href=" https://goog\u034fle.com/accounts/samlredirect?sso_profile=example&amp;login_hint=Synthetic%40gmaiI.com ">Review</a>`);
    const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.deepEqual(result.routing, { kind: 'assessment_required', reason: 'concerns_detected', gaps: [] });
    assert.deepEqual(result.findings.map(({ code }) => code), ['invisible_url_authority', 'google_saml_profile_redirect', 'login_hint_recipient_lookalike', 'concealed_google_saml_recipient_lookalike']);
  }
});

test('HTML Unicode evidence reaches assessment without disclosing body text', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const html = '<p>Private-body Goo<span>&#x34f;</span>gle</p><div>' + '&#x180e;'.repeat(120) + '</div>';
  const input = new TextEncoder().encode('From: sender@example.com\r\nContent-Type: text/html; charset=utf-8\r\n\r\n' + html);
  const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.equal(result.routing.kind, 'assessment_required');
  assert.equal(result.findings.find(({ code }) => code === 'invisible_ascii_word')?.kind, 'concern');
  assert.equal(result.findings.find(({ code }) => code === 'invisible_character_stuffing')?.kind, 'concern');
  assert.match(result.findings.find(({ code }) => code === 'invisible_ascii_word')?.text ?? '', /HTML body/);
  assert.doesNotMatch(JSON.stringify(analysisForModel(result)), /Private-body|Goo|\u180e|\u034f/);
});

test('HTML quotes remain observations and block boundaries do not invent interrupted words', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const html = '<div>A</div><div>&#x34f;B</div><blockquote>Goo<span>&#x34f;</span>gle</blockquote>'
    + '<script>Goo\u034fgle</script><style>Goo\u034fgle</style><template>Goo\u034fgle</template>';
  const input = new TextEncoder().encode('From: sender@example.com\r\nContent-Type: text/html; charset=utf-8\r\n\r\n' + html);
  const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.findings.filter(({ code }) => code === 'invisible_ascii_word').map(({ kind }) => kind), ['observation']);
});

test('HTML script constructs trigger review while CSS declarations and keywords remain observations', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const html = '<div style="display:none">private-preheader</div><script>eval(atob("private-code"))</script>';
  const result = await analyzeEmail(new TextEncoder().encode('From: sender@example.com\r\nContent-Type: text/html\r\n\r\n' + html), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.equal(result.routing.kind, 'assessment_required');
  assert.equal(result.findings.find(({ code }) => code === 'html_script_construct')?.kind, 'concern');
  assert.equal(result.findings.find(({ code }) => code === 'css_hiding_declaration')?.kind, 'observation');
  assert.equal(result.findings.find(({ code }) => code === 'script_keyword_indicators')?.kind, 'observation');
  assert.doesNotMatch(JSON.stringify(analysisForModel(result)), /private-code|private-preheader/);
});

test('quoted scripts and ordinary hidden preheaders do not become current-message concerns', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const html = '<div style="opacity:0">preview</div><blockquote><script>eval(1)</script></blockquote>';
  const result = await analyzeEmail(new TextEncoder().encode('From: sender@example.com\r\nContent-Type: text/html\r\n\r\n' + html), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.findings.map(({ kind }) => kind), ['observation', 'observation', 'observation']);
});

test('a Google parent host does not resemble its directory subdomains or produce registrar leads', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));
  const input = Buffer.from('From: Google <delegation-noreply@google.com>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<a href="https://google.com/accounts/samlredirect?sso_profile=x">Sign in</a>');
  const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.routing, { kind: 'no_concerns_detected' });
  assert.ok(result.comparisons.some(({ result }) => result.kind === 'compared'
    && result.observed.ascii === 'google.com' && result.reference.ascii === 'chat.google.com'
    && result.relationship === 'same_registrable_domain'));
  assert.equal(result.findings.some(({ code }) => code === 'domain_resemblance'), false);
  assert.equal(result.reportingCandidates.some(({ serviceRole }) => serviceRole === 'registrar'), false);
});

test('hidden link characters use singular and plural finding text', async (t) => {
  t.mock.method(globalThis, 'fetch', fixtureFetch([]));

  for (const [padding, expected] of [['\u034f', 'A link hides 1 invisible character in'], ['\u034f\u034f', 'A link hides 2 invisible characters in']]) {
    const input = Buffer.from(`From: sender@example.com\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<a href="https://goo${padding}gle.com/">Example</a>`);
    const result = await analyzeEmail(input, { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.equal(result.findings.find(({ code }) => code === 'invisible_url_authority')?.text.startsWith(expected), true);
  }
});

test('concealed Google SAML rule joins evidence on one unquoted link and retains its references', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));
  const disguised = 'https://goog\u034fle.com/accounts/samlredirect?sso_profile=private-profile&login_hint=synthetic%40gmaiI.com';
  const ordinary = 'https://google.com/accounts/samlredirect?sso_profile=private-profile&login_hint=synthetic%40gmail.com';
  const header = 'From: sender@example.com\r\nTo: synthetic@gmail.com\r\nAuthentication-Results: mx.example; dkim=pass\r\n';

  for (const [body, count] of [
    [disguised, 1],
    [disguised + '\n' + disguised, 2],
    [ordinary, 0],
    [disguised.replace('goog\u034fle', 'google'), 0],
    [disguised.replace('gmaiI', 'gmail'), 0],
    [disguised.replace('/accounts/samlredirect', '/unrecognized'), 0],
    [ordinary.replace('google', 'goog\u034fle') + '\nhttps://accounts.example.com/?login_hint=synthetic%40gmaiI.com', 0],
    ['Optional hyphen: infor\u00admation\n' + ordinary, 0],
  ] satisfies [string, number][]) {
    const result = await analyzeEmail(new TextEncoder().encode(header + 'Content-Type: text/plain; charset=utf-8\r\n\r\n' + body), { network: { dns: true, rdap: true, ipRdap: true }, directory });
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    const combined = result.findings.filter(({ code }) => code === 'concealed_google_saml_recipient_lookalike');
    assert.equal(combined.length, count);
    assert.ok(result.findings.some(({ code }) => code === 'reported_authentication'));

    for (const finding of combined) {
      assert.match(finding.text, /^Likely phishing to steal a password\./);
      const occurrence: typeof result.observations.links[number] | undefined = result.observations.links.find(candidate => candidate.id === finding.evidenceIds[0]);
      assert.equal(occurrence?.result.signIn.kind, 'google_saml');
      assert.equal(occurrence?.context, 'unmarked');
      assert.deepEqual(finding.evidenceIds.slice(1), ['message/p0/header1']);
      assert.ok(assessmentEvidence(result).some(record => record.text === finding.text));
    }

    assert.doesNotMatch(JSON.stringify(analysisForModel(result)), /private-profile|synthetic@/);
  }

  const quoted = await analyzeEmail(new TextEncoder().encode(header + 'Content-Type: text/html; charset=utf-8\r\n\r\n'
    + '<blockquote><a href="' + disguised + '">Quoted attack</a></blockquote>'), { network: { dns: true, rdap: true, ipRdap: true }, directory });
  const embedded = await analyzeEmail(new TextEncoder().encode('Content-Type: message/rfc822\r\n\r\n' + header
    + 'Content-Type: text/plain; charset=utf-8\r\n\r\n' + disguised), { network: { dns: true, rdap: true, ipRdap: true }, directory });

  for (const result of [quoted, embedded]) {
    if (result.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.ok(result.findings.some(({ code, kind }) => code === 'invisible_url_authority' && kind === 'observation'));
    assert.equal(result.findings.some(({ code }) => code === 'concealed_google_saml_recipient_lookalike'), false);
  }

  assert.equal(calls.some(url => /samlredirect|private-profile|gmaii\.com/.test(url)), false);
});

test('all eight lookup permissions keep planned skips and independently gate DNS and both registrations', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', fixtureFetch(calls));
  const message = Buffer.from('Subject: Hello\r\n\r\nhttps://example.com/action https://188.114.96.1/action');

  for (const dns of [false, true]) {
    for (const rdap of [false, true]) {
      for (const ipRdap of [false, true]) {
        calls.length = 0;
        const result = await analyzeEmail(message, { directory, network: { dns, rdap, ipRdap } });
        assert.equal(result.kind, 'analyzed');
        if (result.kind !== 'analyzed') assert.fail('Expected analysis');
        assert.deepEqual(result.lookupPermission, { dns, rdap, ipRdap });
        assert.deepEqual(result.dns.map(check => check.result.kind), dns ? ['answered', 'answered', 'answered'] : ['skipped', 'skipped', 'skipped']);
        assert.deepEqual(result.rdap.map(check => check.result.kind), rdap ? ['found'] : ['skipped']);
        assert.deepEqual(result.ipRdap.map(check => check.address), dns ? ['188.114.96.1', '188.114.96.0'] : ['188.114.96.1']);
        assert.deepEqual(result.ipRdap.map(check => check.result.kind), dns ? (ipRdap ? ['found', 'found'] : ['skipped', 'skipped']) : (ipRdap ? ['found'] : ['skipped']));

        for (const check of [...result.dns, ...result.rdap, ...result.ipRdap]) {
          if (check.result.kind === 'skipped') assert.deepEqual(check.result, { kind: 'skipped', reason: 'offline' });
        }

        assert.equal(calls.some(url => url.includes('cloudflare-dns.com')), dns);
        assert.equal(calls.some(url => url.endsWith('/rdap/dns.json')), rdap);
        assert.equal(calls.some(url => url.endsWith('/rdap/ipv4.json')), ipRdap);
        if (!dns && !rdap && !ipRdap) assert.equal(calls.length, 0);
        assert.deepEqual(result.retries, []);
        assert.deepEqual(result.routing, { kind: 'no_concerns_detected' });
      }
    }
  }
});

test('offline plans beyond every budget retain all targets without recovery or cancellation relabeling', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
  const controller = new AbortController();
  const cancellingDirectory = { ...directory, lookup: (...args: Parameters<typeof directory.lookup>) => {
    controller.abort();

    return directory.lookup(...args);
  } };
  const links = Array.from({ length: 20 }, (_, index) => `https://target${index}.com/ https://188.114.96.${index}/`).join(' ');
  const result = await analyzeEmail(Buffer.from('Subject: Hello\r\n\r\n' + links), {
    directory: cancellingDirectory, signal: controller.signal, network: { dns: false, rdap: false, ipRdap: false },
  });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.equal(result.dns.length, 60);
  assert.equal(result.rdap.length, 20);
  assert.equal(result.ipRdap.length, 20);

  for (const check of [...result.dns, ...result.rdap, ...result.ipRdap]) assert.deepEqual(check.result, { kind: 'skipped', reason: 'offline' });

  assert.deepEqual(result.retries, []);
  assert.equal(fetch.mock.callCount(), 0);
});

test('overlapping online and offline analyses keep their own permission and results', async (t) => {
  const calls: string[] = [];
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const healthy = fixtureFetch(calls);
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    entered.resolve();
    await release.promise;

    return healthy(input);
  });
  const message = Buffer.from('Subject: Hello\r\n\r\nhttps://example.com/');
  const online = analyzeEmail(message, { directory, network: { dns: true, rdap: true, ipRdap: true } });
  await entered.promise;

  try {
    const offline = await analyzeEmail(message, { directory, network: { dns: false, rdap: false, ipRdap: false } });
    assert.equal(offline.kind, 'analyzed');
    if (offline.kind !== 'analyzed') assert.fail('Expected analysis');
    assert.deepEqual(offline.dns.map(check => check.result), Array(3).fill({ kind: 'skipped', reason: 'offline' }));
    assert.deepEqual(offline.routing, { kind: 'no_concerns_detected' });
  } finally {
    release.resolve();
  }

  const completed = await online;
  assert.equal(completed.kind, 'analyzed');
  if (completed.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(completed.dns.map(check => check.result.kind), ['answered', 'answered', 'answered']);
  assert.equal(completed.rdap[0].result.kind, 'found');
  assert.equal(completed.ipRdap[0].result.kind, 'found');
});

test('a missed planning gate reaches the real transport denial without retrying or crashing analysis', () => {
  // An isolated module mock supplies denied permission at the lookup boundary while planning permits it.
  // The real lookup and transport still run, so this exercises recovery after an unexpected denial.
  const script = `
    import { mock } from 'node:test';
    const base = process.argv[1];
    const denied = { dns: false, rdap: false, ipRdap: false };
    const attempts = { dns: 0, rdap: 0, ipRdap: 0 };
    let calls = 0;
    globalThis.fetch = async () => { calls++; throw new Error('unexpected network'); };
    for (const [file, name, kind] of [['dns', 'lookupDns', 'dns'], ['rdap', 'lookupRdap', 'rdap'], ['ip-rdap', 'lookupIpRdap', 'ipRdap']]) {
      const url = new URL('../lookups/' + file + '.ts', base).href;
      const original = await import(url);
      mock.module(url, { namedExports: { ...original, [name]: (target) => {
        attempts[kind]++;
        return original[name](target, { network: denied });
      } } });
    }
    const { analyzeEmail } = await import(base);
    const { loadBrandDirectory } = await import(new URL('../node/load-brand-directory.ts', base).href);
    const result = await analyzeEmail(Buffer.from('Subject: Hello\\r\\n\\r\\nhttps://example.com/ https://8.8.8.8/'), {
      directory: await loadBrandDirectory(), network: { dns: true, rdap: true, ipRdap: true },
    });
    if (result.kind !== 'analyzed') throw new Error('Expected analysis');
    process.stdout.write(JSON.stringify({ kind: result.kind, retries: result.retries, routing: result.routing,
      outcomes: [...result.dns, ...result.rdap, ...result.ipRdap].map(check => check.result.reason), attempts, calls }));
  `;
  const output = execFileSync(process.execPath, ['--experimental-test-module-mocks', '--input-type=module', '-e', script,
    new URL('./analyze-email.ts', import.meta.url).href], { encoding: 'utf8', timeout: 10_000 });
  assert.deepEqual(JSON.parse(output), {
    kind: 'analyzed', retries: [], calls: 0, attempts: { dns: 3, rdap: 1, ipRdap: 1 },
    outcomes: ['permission_denied', 'permission_denied', 'permission_denied', 'permission_denied', 'permission_denied'],
    routing: { kind: 'assessment_required', reason: 'incomplete_checks', gaps: [
      { sourceId: 'dns0', reason: 'unavailable:permission_denied' },
      { sourceId: 'dns1', reason: 'unavailable:permission_denied' },
      { sourceId: 'dns2', reason: 'unavailable:permission_denied' },
      { sourceId: 'rdap0', reason: 'unavailable:permission_denied' },
      { sourceId: 'ip0', reason: 'unavailable:permission_denied' },
    ] },
  });
});

test('a rejected supplemental evaluator preserves completed analysis without exposing its exception', async () => {
  const network = { dns: false, rdap: false, ipRdap: false };
  const original = Buffer.from('From: Sender <a@example.com>\r\n\r\nHello');
  const baseline = await analyzeEmail(original, { directory, network });
  const result = await analyzeEmail(original, { directory, network, mql: { direction: 'unknown',
    evaluate: async () => { throw new Error('private credential in exception'); } } });
  if (baseline.kind !== 'analyzed' || result.kind !== 'analyzed') assert.fail('Expected completed analysis');
  assert.deepEqual(result.mqlEvaluation, { kind: 'unavailable', reason: 'process_failure' });
  assert.deepEqual(result.routing, baseline.routing);
  assert.deepEqual(result.findings, baseline.findings);
  assert.doesNotMatch(JSON.stringify(analysisForModel(result)), /private credential/);
});
