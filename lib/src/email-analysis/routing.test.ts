import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeEmail } from './analyze-email.ts';
import { loadBrandDirectory } from '../node/load-brand-directory.ts';
import { routeAnalysis } from './routing.ts';
import { lookupDns } from '../lookups/dns.ts';

test('an unexpected transport denial is a material gap even for an image-only host', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected network'); });
  const network = { dns: false, rdap: false, ipRdap: false };
  const result = await analyzeEmail(Buffer.from('Content-Type: text/html\r\n\r\n<img src="https://example.com/logo">'), {
    directory: await loadBrandDirectory(), network,
  });
  assert.equal(result.kind, 'analyzed');
  if (result.kind !== 'analyzed') assert.fail('Expected analysis');
  assert.deepEqual(result.routing, { kind: 'no_concerns_detected' });
  const check = result.dns[0];
  check.result = await lookupDns(check.query, { network });
  assert.deepEqual(routeAnalysis(result, []), { kind: 'assessment_required', reason: 'incomplete_checks',
    gaps: [{ sourceId: 'dns0', reason: 'unavailable:permission_denied' }] });
  assert.equal(fetch.mock.callCount(), 0);
});
