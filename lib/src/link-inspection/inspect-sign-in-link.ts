/**
 * Checks a link's spelling for sign-in tricks without opening it or looking anything up.
 * It finds hidden characters in the hostname, Google single sign-on links, and login_hint
 * addresses that imitate a known address, such as gmaiI.com (capital I) for gmail.com.
 */
import { domainToASCII } from 'node:url';
import { skeleton, UNICODE_VERSION } from '@moderation-api/unicode-spoofing';
import { inspectDefaultIgnorables } from '../unicode/inspect-default-ignorables.ts';

/**
 * Accepts a bounded original spelling and its corresponding parsed HTTP(S) URL.
 * Optional reference identities supply mailbox addresses, domains, and evidence IDs.
 * Returns hidden-character counts for the hostname, whether it is a Google SSO link, and any imitated addresses.
 * Inspects at most eight login hints and reports how many were omitted.
 * The caller bounds the reference list. No network requests are made.
 */
export function inspectSignInLink({ original, url, referenceIdentities = [] }: {
  original: string;
  url: URL;
  referenceIdentities?: { sourceId: string; address: string; domain: string }[];
}) {
  // Browsers ignore surrounding spaces and line breaks and accept backslashes after https:.
  // Read the hostname the same way, so ' https:\\host' cannot hide characters from this check.
  // oxlint-disable-next-line no-control-regex -- WHATWG URL preprocessing explicitly strips ASCII C0 controls.
  const spelling = original.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '').replace(/[\t\r\n]/g, '');
  const authority = spelling.match(/^(?:https?:[\\/]*|[\\/]{2})([^\\/?#]*)/iu)?.[1] ?? '';
  const authorityUnicode = inspectDefaultIgnorables(authority);
  // A Google SAML profile selects configuration, not a destination we can infer locally.
  // Google documents separately configured IdP sign-in URLs:
  // https://knowledge.workspace.google.com/admin/apps/setting-up-sso
  const googleSamlProfile = ['google.com', 'www.google.com'].includes(url.hostname)
    && url.pathname === '/accounts/samlredirect' && Boolean(url.searchParams.get('sso_profile'));
  const hints = url.searchParams.getAll('login_hint');
  const identityLookalikes: { referenceSourceId: string; hintDomain: string; referenceDomain: string }[] = [];

  for (const hint of hints.slice(0, 8)) {
    const mailbox = hint.match(/^([^@\s]{1,64})@([^@\s]{1,253})$/u);
    if (!mailbox) continue;
    const [, local, domain] = mailbox;
    const ascii = domainToASCII(domain).toLowerCase();
    if (!ascii) continue;

    for (const identity of referenceIdentities) {
      const at = identity.address.lastIndexOf('@');
      const referenceDomain = domainToASCII(identity.domain).toLowerCase();
      if (!referenceDomain || ascii === referenceDomain) continue;
      if (local.toLowerCase() !== identity.address.slice(0, at).toLowerCase()) continue;
      // Retain original-case UTS 39 skeletons: lowercasing first loses the capital-I/l distinction.
      // Dependency implementation:
      // https://github.com/moderation-api/unicode-spoofing/blob/df35416fd20a2011d1e9fa59f4d2a864e11449a2/src/confusables.ts#L23-L35
      const referenceSkeletons = new Set([skeleton(identity.domain), skeleton(referenceDomain)]);
      if (!referenceSkeletons.has(skeleton(domain)) && !referenceSkeletons.has(skeleton(ascii))) continue;
      identityLookalikes.push({ referenceSourceId: identity.sourceId, hintDomain: ascii, referenceDomain });
    }
  }

  return { authorityUnicode, googleSamlProfile, identityLookalikes, confusablesUnicodeVersion: UNICODE_VERSION, hintsOmitted: Math.max(0, hints.length - 8) };
}
