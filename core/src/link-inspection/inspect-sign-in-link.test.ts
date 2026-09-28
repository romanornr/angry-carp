import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectSignInLink } from './inspect-sign-in-link.ts';

const referenceIdentities = [{ sourceId: 'message/p0/header1', address: 'synthetic@gmail.com', domain: 'gmail.com' }];

test('matches original-case domain skeletons without equating mismatches or ordinary SSO with phishing', () => {
  const inspect = (original: string) => inspectSignInLink({ original, url: new URL(original), referenceIdentities });
  const suspicious = inspect('https://goog\u034fle.com/accounts/samlredirect?sso_profile=example&login_hint=synthetic%40gmaiI.com');
  assert.partialDeepStrictEqual(suspicious, { signIn: { kind: 'google_saml', profileParameters: 1 }, authorityUnicode: { count: 1 },
    identityLookalikes: [{ referenceSourceId: 'message/p0/header1', hintDomain: 'gmaii.com', referenceDomain: 'gmail.com' }] });

  for (const hint of ['synthetic%40gmail.com', 'different%40gmaiI.com', 'synthetic%40unrelated.com']) {
    const ordinary = inspect(`https://google.com/accounts/samlredirect?sso_profile=example&login_hint=${hint}`);
    assert.partialDeepStrictEqual(ordinary, { signIn: { kind: 'google_saml', profileParameters: 1 }, authorityUnicode: { count: 0 }, identityLookalikes: [] });
  }

  const uppercaseRecipient = inspectSignInLink({ original: 'https://google.com/?login_hint=synthetic%40gmaiI.com',
    url: new URL('https://google.com/?login_hint=synthetic%40gmaiI.com'), referenceIdentities: [{ sourceId: 'to', address: 'synthetic@GMAIL.COM', domain: 'GMAIL.COM' }] });
  assert.equal(uppercaseRecipient.identityLookalikes.length, 1);
  assert.equal(inspect('https://google.com.attacker.com/accounts/samlredirect?sso_profile=example').signIn.kind, 'none');
  assert.equal(inspect('https://google.com/accounts/samlredirect?sso_profile=').signIn.kind, 'none');
  assert.equal(inspect('https://google.com/other?sso_profile=example').signIn.kind, 'none');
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
  assert.partialDeepStrictEqual(result, { signIn: { kind: 'google_saml', profileParameters: 1 }, identityLookalikes: [], hintsOmitted: 0 });
});

test('recognizes Microsoft authorization endpoints and exact requested scopes without granting trust', () => {
  for (const host of ['login.microsoftonline.com', 'login.microsoftonline.us']) {
    for (const tenant of ['common', 'consumers', 'organizations']) {
      for (const path of ['oauth2/authorize', 'oauth2/v2.0/authorize']) {
        const original = `https://${host}/${tenant}/${path}?client_id=private&scope=Mail.ReadBasic%20offline_access&scope=Mail.Send`;
        const result = inspectSignInLink({ original, url: new URL(original) });
        assert.deepEqual(result.signIn, { kind: 'microsoft_oauth', clientParameters: 1, scopeParameters: 2,
          mailboxAccessRequested: true, offlineAccessRequested: true, scopesOmitted: 0 });
        assert.equal(result.recipientComparison, 'not_applicable');
        assert.doesNotMatch(JSON.stringify(result), /private/);
      }
    }
  }

  const original = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?scope=Mail.ReadBasic%20Offline_Access';
  assert.partialDeepStrictEqual(inspectSignInLink({ original, url: new URL(original) }).signIn,
    { kind: 'microsoft_oauth', mailboxAccessRequested: false, offlineAccessRequested: false });

  const qualified = 'https://login.microsoftonline.com/common/oauth2/authorize?scope=https%3A%2F%2Fgraph.microsoft.com%2FMail.Read';
  assert.partialDeepStrictEqual(inspectSignInLink({ original: qualified, url: new URL(qualified) }).signIn,
    { kind: 'microsoft_oauth', mailboxAccessRequested: true });

  for (const original of [
    'https://login.microsoftonline.com.attacker.test/common/oauth2/authorize',
    'https://login.microsoftonline.com@attacker.test/common/oauth2/authorize',
    'https://login.microsoftonline.com/common/oauth2/token',
    'https://login.microsoftonline.com/common/oauth2/authorize-fake',
    'https://login.microsoftonline.com/tenant-specific/oauth2/authorize',
    'https://unrelated.test/?next=https://login.microsoftonline.com/common/oauth2/authorize',
  ]) assert.deepEqual(inspectSignInLink({ original, url: new URL(original) }).signIn, { kind: 'none' });
});

test('duplicate selectors and bounded scope evidence cannot hide recognition', () => {
  const original = 'https://google.com/accounts/samlredirect?sso_profile=&sso_profile=private';
  assert.deepEqual(inspectSignInLink({ original, url: new URL(original) }).signIn, { kind: 'google_saml', profileParameters: 2 });
  const scopes = Array.from({ length: 65 }, (_, i) => `synthetic${i}`).join(' ');
  const oauth = `https://login.microsoftonline.com/common/oauth2/authorize?scope=${encodeURIComponent(scopes)}&scope=Mail.Read`;
  assert.deepEqual(inspectSignInLink({ original: oauth, url: new URL(oauth) }).signIn,
    { kind: 'microsoft_oauth', clientParameters: 0, scopeParameters: 2,
      mailboxAccessRequested: false, offlineAccessRequested: false, scopesOmitted: 2 });
  const hint = 'https://google.com/?login_hint=synthetic%40gmail.com';
  assert.equal(inspectSignInLink({ original: hint, url: new URL(hint) }).recipientComparison, 'unavailable');
});
