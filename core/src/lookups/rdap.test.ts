import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as v from 'valibot';
import { domainSchema, lookupRdap } from './rdap.ts';

const domain = v.parse(domainSchema, 'EXAMPLE.COM');
const network = { dns: true, rdap: true, ipRdap: true };
const bootstrapUrl = 'https://data.iana.org/rdap/dns.json';
const directory = { services: [[['com'], ['https://registry.example/rdap/']]] };
const sourceUrl = 'https://registry.example/rdap/domain/example.com';
const record = {
  objectClassName: 'domain',
  ldhName: 'EXAMPLE.COM',
  status: ['server transfer prohibited'],
  events: [{ eventAction: 'registration', eventDate: '2020-01-02T00:00:00Z' }],
  entities: [
    {
      roles: ['registrar'],
      publicIds: [{ type: 'IANA Registrar ID', identifier: '123' }],
      vcardArray: ['vcard', [['fn', {}, 'text', 'Example Registrar']]],
      entities: [{
        roles: ['abuse'],
        vcardArray: ['vcard', [['email', {}, 'text', 'abuse@registrar.example']]],
      }],
    },
    {
      roles: ['registrant'],
      vcardArray: ['vcard', [['email', {}, 'text', 'private@owner.example']]],
    },
    {
      roles: ['abuse'],
      vcardArray: ['vcard', [['email', {}, 'text', 'unattributed@registry.example']]],
    },
  ],
  links: [{ rel: 'related', href: 'https://candidate.example/download' }],
};

test('returns attributed registration evidence without personal data or referral requests', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === bootstrapUrl) return Response.json(directory);
    if (url === sourceUrl) return Response.json(record);
    throw new Error('Unexpected destination');
  });

  const { retrievedAt, discovery, ...evidence } = await lookupRdap(domain, { network });
  assert.equal(Number.isFinite(Date.parse(retrievedAt)), true);
  assert.equal(discovery?.sourceUrl, bootstrapUrl);
  assert.deepEqual(evidence, {
    queriedDomain: 'example.com', sourceUrl, kind: 'found',
    status: ['server transfer prohibited'],
    events: [{ eventAction: 'registration', eventDate: '2020-01-02T00:00:00Z' }],
    registrars: [{ name: 'Example Registrar', ianaId: '123', abuseEmails: ['abuse@registrar.example'] }],
  });
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => url), [bootstrapUrl, sourceUrl]);

  for (const { arguments: [, options] } of fetch.mock.calls) {
    assert.deepEqual(options?.headers, { accept: 'application/rdap+json, application/json' });
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'manual');
  }
});

test('validates domain tool inputs and rejects URLs, paths, addresses, IPs, and malformed names', () => {
  assert.equal(v.parse(domainSchema, 'EXAMPLE.COM'), 'example.com');

  for (const input of ['https://example.com', '../auth.json', 'me@example.com', '127.0.0.1', 'localhost', '-bad.com', 'x'.repeat(64) + '.com']) {
    assert.equal(v.safeParse(domainSchema, input).success, false, input);
  }
});

test('selects the longest IANA suffix and retains the supplied query domain', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('dns.json')) return Response.json({ services: [
      [['uk'], ['https://wrong.example/']],
      [['co.uk'], ['https://registry.example/rdap/']],
    ] });
    assert.equal(url, 'https://registry.example/rdap/domain/example.co.uk');

    return Response.json({ ...record, ldhName: 'example.co.uk' });
  });
  const result = await lookupRdap(v.parse(domainSchema, 'example.co.uk'), { network });
  assert.equal(result.kind, 'found');
  assert.equal(result.sourceUrl, 'https://registry.example/rdap/domain/example.co.uk');
});

test('distinguishes absent records, throttling, redirects, bad data, and incomplete contacts', async (t) => {
  let reply = new Response(null, { status: 404 });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('dns.json')) return Response.json(directory);
    assert.equal(url, sourceUrl);

    return reply;
  });

  for (const [status, expected] of [
    [404, { kind: 'not_found' }], [429, { kind: 'http_error', status: 429 }], [302, { kind: 'unavailable', reason: 'redirected' }],
  ] as const) {
    reply = new Response(null, { status, headers: { location: 'http://127.0.0.1/private' } });
    const { retrievedAt, discovery, ...evidence } = await lookupRdap(domain, { network });
    assert.equal(discovery?.sourceUrl, bootstrapUrl);
    assert.deepEqual(evidence, { queriedDomain: 'example.com', sourceUrl, ...expected });
  }

  reply = Response.json({ ...record, ldhName: 'different.com' });
  assert.equal((await lookupRdap(domain, { network })).kind, 'unavailable');
  reply = Response.json({ objectClassName: 'domain', ldhName: 'example.com' });
  const result = await lookupRdap(domain, { network });
  assert.equal(result.kind, 'found');
  assert.deepEqual(result.registrars, []);
});

test('sanitizes network errors and bounds streamed responses', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('private runtime detail');
  });
  const failed = await lookupRdap(domain, { network });
  const { retrievedAt, discovery, ...evidence } = failed;
  assert.deepEqual(evidence, {
    queriedDomain: 'example.com', sourceUrl: bootstrapUrl,
    kind: 'unavailable', reason: 'request_failed',
  });
  fetch.mock.mockImplementation(async () => new Response('x'.repeat(512 * 1024 + 1)));
  const oversized = await lookupRdap(domain, { network });
  assert.equal(oversized.kind, 'unavailable');
  assert.equal(oversized.reason, 'response_too_large');
});

test('does not invent a service when IANA has none or offers an unsafe endpoint', async (t) => {
  let services: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ services }));

  for (const endpoints of [
    [], ['http://registry.example/'], ['https://user:password@registry.example/'], ['https://127.0.0.1/'],
    ['https://registry.example:8443/'], ['https://registry.example/?x=1'], ['https://registry.example/#fragment'],
  ]) {
    services = [[['com'], endpoints]];
    const result = await lookupRdap(domain, { network });
    assert.equal(result.kind, 'no_service', endpoints[0]);
  }
});

test('denied domain registration retains discovery endpoint and never fetches', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
  const result = await lookupRdap(domain, { network: { dns: true, rdap: false, ipRdap: true } });
  assert.partialDeepStrictEqual(result, { kind: 'unavailable', reason: 'permission_denied', queriedDomain: 'example.com',
    sourceUrl: bootstrapUrl, discovery: null });
  assert.equal(fetch.mock.callCount(), 0);
});
