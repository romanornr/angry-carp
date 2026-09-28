import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestJson } from './request-json.ts';

test('denied DNS, discovery and registry requests return a named failure before fetch', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ answer: 42 }));
  const network = { dns: false, rdap: false, ipRdap: false };
  const signal = new AbortController().signal;

  for (const lookupKind of ['dns', 'rdap', 'ipRdap'] as const) {
    for (const url of ['https://cloudflare-dns.com/dns-query', 'https://data.iana.org/rdap/dns.json', 'https://registry.example/domain/example.com']) {
      assert.deepEqual(await requestJson({ url, signal, accept: 'application/json', lookupKind, network }),
        { kind: 'unavailable', reason: 'permission_denied' });
    }
  }

  assert.equal(fetch.mock.callCount(), 0);
  assert.partialDeepStrictEqual(await requestJson({ url: 'https://example.com/', signal, accept: 'application/json',
    lookupKind: 'dns', network: { dns: true, rdap: false, ipRdap: false } }), { kind: 'received', body: { answer: 42 } });
  assert.equal(fetch.mock.callCount(), 1);
});
