import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectSignInLink } from './inspect-sign-in-link.ts';

const referenceIdentities = [{ sourceId: 'message/p0/header1', address: 'synthetic@gmail.com', domain: 'gmail.com' }];

test('matches original-case domain skeletons without equating mismatches or ordinary SSO with phishing', () => {
  const inspect = (original: string) => inspectSignInLink({ original, url: new URL(original), referenceIdentities });
  const suspicious = inspect('https://goog\u034fle.com/accounts/samlredirect?sso_profile=example&login_hint=synthetic%40gmaiI.com');
  assert.partialDeepStrictEqual(suspicious, { googleSamlProfile: true, authorityUnicode: { count: 1 },
    identityLookalikes: [{ referenceSourceId: 'message/p0/header1', hintDomain: 'gmaii.com', referenceDomain: 'gmail.com' }] });

  for (const hint of ['synthetic%40gmail.com', 'different%40gmaiI.com', 'synthetic%40unrelated.com']) {
    const ordinary = inspect(`https://google.com/accounts/samlredirect?sso_profile=example&login_hint=${hint}`);
    assert.partialDeepStrictEqual(ordinary, { googleSamlProfile: true, authorityUnicode: { count: 0 }, identityLookalikes: [] });
  }

  const uppercaseRecipient = inspectSignInLink({ original: 'https://google.com/?login_hint=synthetic%40gmaiI.com',
    url: new URL('https://google.com/?login_hint=synthetic%40gmaiI.com'), referenceIdentities: [{ sourceId: 'to', address: 'synthetic@GMAIL.COM', domain: 'GMAIL.COM' }] });
  assert.equal(uppercaseRecipient.identityLookalikes.length, 1);
  assert.equal(inspect('https://google.com.attacker.com/accounts/samlredirect?sso_profile=example').googleSamlProfile, false);
  assert.equal(inspect('https://google.com/accounts/samlredirect?sso_profile=').googleSamlProfile, false);
  assert.equal(inspect('https://google.com/other?sso_profile=example').googleSamlProfile, false);
});

test('bounded hint inspection reports omissions rather than silently claiming coverage', () => {
  const original = 'https://google.com/?' + new URLSearchParams(Array.from({ length: 9 }, (): [string, string] => ['login_hint', 'synthetic@gmaiI.com'])).toString();
  const result = inspectSignInLink({ original, url: new URL(original), referenceIdentities });
  assert.equal(result.hintsOmitted, 1);
  assert.equal(result.identityLookalikes.length, 8);
  assert.equal(result.identityLookalikes[0].hintDomain, 'gmaii.com');
});

test('URL parser accepted whitespace and special-scheme separators retain invisible authority evidence', () => {
  for (const original of [' https://goo\u034fgle.com/x ', 'https:\\\\goo\u034fgle.com/x', 'https:goo\u034fgle.com/x']) {
    const result = inspectSignInLink({ original, url: new URL(original), referenceIdentities });
    assert.equal(result.authorityUnicode.count, 1);
  }

  const original = 'https://google.com/?login_hint=Synthetic%40gmaiI.com';
  const result = inspectSignInLink({ original, url: new URL(original), referenceIdentities });
  assert.equal(result.identityLookalikes.length, 1);
});

test('a link from chat can be inspected without email headers or reference identities', () => {
  const original = 'https://google.com/accounts/samlredirect?sso_profile=synthetic-profile';
  const result = inspectSignInLink({ original, url: new URL(original) });
  assert.partialDeepStrictEqual(result, { googleSamlProfile: true, identityLookalikes: [], hintsOmitted: 0 });
});
