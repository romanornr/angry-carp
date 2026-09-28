/**
 * Checks a link's spelling for sign-in tricks without opening it or looking anything up.
 * It finds hidden characters in the hostname, Google SAML and Microsoft OAuth links, and login_hint
 * addresses that imitate a known address, such as gmaiI.com (capital I) for gmail.com.
 */
import { domainToASCII } from 'node:url';
import { skeleton, UNICODE_VERSION } from '@moderation-api/unicode-spoofing';
import { inspectDefaultIgnorables } from '../unicode/inspect-default-ignorables.ts';

type SignIn =
  | { kind: 'none' }
  | { kind: 'google_saml'; profileParameters: number }
  | { kind: 'microsoft_oauth'; clientParameters: number; scopeParameters: number;
      mailboxAccessRequested: boolean; offlineAccessRequested: boolean; scopesOmitted: number };

/**
 * Accepts a bounded original spelling and its corresponding parsed HTTP(S) URL.
 * Optional reference identities supply mailbox addresses, domains, and evidence IDs.
 * Returns hostname character counts, a recognized sign-in mechanism, and any imitated addresses.
 * Inspects at most eight login hints and retains at most 64 distinct scope values, reporting omissions.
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
  const signIn = recognizeSignIn(url);
  const hints = url.searchParams.getAll('login_hint');
  const identityLookalikes: { referenceSourceId: string; hintDomain: string; referenceDomain: string }[] = [];
  let mailboxHints = 0;

  for (const hint of hints.slice(0, 8)) {
    const mailbox = hint.match(/^([^@\s]{1,64})@([^@\s]{1,253})$/u);
    if (!mailbox) continue;
    const [, local, domain] = mailbox;
    const ascii = domainToASCII(domain).toLowerCase();
    if (!ascii) continue;
    mailboxHints++;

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

  let recipientComparison: 'not_applicable' | 'attempted' | 'unavailable' = 'not_applicable';
  if (mailboxHints) recipientComparison = referenceIdentities.length ? 'attempted' : 'unavailable';

  return { authorityUnicode, signIn, identityLookalikes, recipientComparison,
    confusablesUnicodeVersion: UNICODE_VERSION, hintsOmitted: Math.max(0, hints.length - 8) };
}

function recognizeSignIn(url: URL): SignIn {
  if (!['http:', 'https:'].includes(url.protocol) || url.port) return { kind: 'none' };
  const profiles = url.searchParams.getAll('sso_profile');

  // A Google SAML profile selects configuration, not a destination we can infer locally.
  // Google documents separately configured IdP sign-in URLs:
  // https://knowledge.workspace.google.com/admin/apps/setting-up-sso
  if (['google.com', 'www.google.com'].includes(url.hostname) && url.pathname === '/accounts/samlredirect'
    && profiles.some(value => value.trim().length > 0)) return { kind: 'google_saml', profileParameters: profiles.length };

  // Adapted from Microsoft's OAuth email query, copyright Microsoft Corporation (MIT).
  // https://github.com/Azure/Azure-Sentinel/blob/f6cc4352c34b84d781735967808cfc953376e7f2/Solutions/Microsoft%20Defender%20XDR/Hunting%20Queries/Email%20and%20Collaboration%20Queries/Custom%20Detections/Potential%20OAuth%20phishing%20email%20delivered%20into%20Inbox.yaml#L15-L22
  // Use parsed hosts and complete authorization paths instead of Kusto term matching and joins.
  // Keep each occurrence; recognition does not establish app ownership or granted access.
  // License: core/licenses/microsoft-sentinel-MIT.txt.
  if (!['login.microsoftonline.com', 'login.microsoftonline.us'].includes(url.hostname)
    || !/^\/(?:common|consumers|organizations)\/oauth2\/(?:v2\.0\/)?authorize\/?$/.test(url.pathname)) return { kind: 'none' };

  const scopeParameters = url.searchParams.getAll('scope');
  const scopes = new Set<string>();
  let scopesOmitted = 0;

  for (const value of scopeParameters) {
    const tokens = value.split(/\s+/u).filter(Boolean);

    for (const token of tokens) {
      if (scopes.size < 64 || scopes.has(token)) scopes.add(token);
      else scopesOmitted++;
    }
  }

  // Exact membership follows Microsoft's granted-scope rule, applied here only to requested scopes.
  // https://github.com/Azure/Azure-Sentinel/blob/f6cc4352c34b84d781735967808cfc953376e7f2/Solutions/Microsoft%20Entra%20ID/Analytic%20Rules/EndUserConsentMailboxOfflineAccess.yaml#L52-L59
  // Repeated scope parameters are combined as supplied evidence, not as a prediction of server precedence.
  // A missing resource prefix means Microsoft Graph; retain exact scope spelling in both forms.
  // https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc
  return { kind: 'microsoft_oauth', clientParameters: url.searchParams.getAll('client_id').length,
    scopeParameters: scopeParameters.length,
    mailboxAccessRequested: ['Mail.Read', 'Mail.ReadWrite', 'Mail.Send', 'MailboxSettings.ReadWrite'].some(scope =>
      scopes.has(scope) || scopes.has(`https://graph.microsoft.com/${scope}`)),
    offlineAccessRequested: scopes.has('offline_access'), scopesOmitted };
}
