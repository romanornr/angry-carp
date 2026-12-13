/**
 * Records hosts and names from parsed message parts and headers.
 * A host's role matters because an image and its enclosing link can lead to different places.
 *
 * Steps:
 * 1. Extract occurrences from HTML, plain text, and parsed headers.
 * 2. Give each host an ID, source location, role, and quote or embedded-message context.
 * 3. Keep parsing and extraction limitations with the observations.
 *
 * Design choices:
 * - Repeated hosts remain separate occurrences so findings can cite where each appeared.
 * - The same role priority is used for lookup selection and model-input limits.
 * - Quote markers describe message structure without proving who wrote the content.
 *
 * See docs/email-analysis.md for the observation format and limits.
 */
import { domainToASCII } from 'node:url';
import { parse as parseDomain } from 'tldts';
import * as v from 'valibot';
import addresses from 'email-addresses';
import { extractEmailLinks, type EmailLinks } from '../email-links/extract-links.ts';
import { domainSchema } from '../lookups/rdap.ts';
import { ipAddressSchema } from '../lookups/ip-rdap.ts';
import { inspectDefaultIgnorables } from '../unicode/inspect-default-ignorables.ts';
import { inspectSignInLink } from '../link-inspection/inspect-sign-in-link.ts';
import { recipientFields, senderFields, type ParsedMessage } from './parse-message.ts';

// IDNA conversion uses a URL host parser, which would otherwise discard a slash and its suffix.
const observedDomainSchema = v.pipe(v.string(), v.maxLength(1024),
  v.regex(/^[^/\\:@?#%\s]+$/u), v.transform(domainToASCII), domainSchema);

const senderRole = v.picklist(senderFields);

export type HostObservation = {
  id: string;
  sourceId: string;
  messageId: string;
  role: 'action' | 'text-reference' | 'image' | 'from' | 'sender' | 'reply-to' | 'return-path' | 'authentication' | 'mail-from' | 'signature';
  context: 'marked_quote' | 'unmarked' | 'embedded_message';
  host: string;
  enclosingActionId: string | null;
};

export type CoverageGap = { sourceId: string; reason: string };

const priority: Record<HostObservation['role'], number> = {
  action: 0, 'mail-from': 1, 'return-path': 2, from: 3, sender: 4, 'reply-to': 5,
  authentication: 6, signature: 7, 'text-reference': 8, image: 9,
};

/** Returns a sorted copy using the same priority for lookup selection and model-input limits. */
export function prioritizeHosts(hosts: HostObservation[]): HostObservation[] {
  return hosts.toSorted((a, b) => {
    if (a.context === 'unmarked' && b.context !== 'unmarked') return -1;
    if (b.context === 'unmarked' && a.context !== 'unmarked') return 1;
    return priority[a.role] - priority[b.role];
  });
}

/** Retains each host and its source part. Quote markers identify structure without verifying authorship. */
export function observeMessage(message: ParsedMessage) {
  const hosts: HostObservation[] = [];
  const html: { sourceId: string; result: EmailLinks }[] = [];
  const names: { sourceId: string; value: string; context: HostObservation['context'] }[] = [];
  const gaps: CoverageGap[] = [...message.limitations];
  const text: { sourceId: string; context: HostObservation['context']; field: 'subject' | 'plain_body' | 'html_body'; unicode: ReturnType<typeof inspectDefaultIgnorables> }[] = [];

  // Anchor text is null for links found in plain text, which have no anchor.
  const links: { id: string; context: HostObservation['context']; destination: { original: string; path: string; hostname: string; fragment: string; query: string };
    anchorText: { text: string; truncated: boolean } | null; result: ReturnType<typeof inspectSignInLink> }[] = [];
  const recipients = new Map<string, { entries: { sourceId: string; address: string; domain: string }[]; incomplete: boolean }>();

  for (const observed of message.messages) {
    const fields = observed.addresses.filter(({ field }) => recipientFields.has(field));
    const entries = fields.flatMap(({ headerIndex, result }) => {
      if (result.kind !== 'parsed') return [];
      return result.addresses.map(({ address, domain }) => ({ sourceId: `${observed.rootPartId}/header${headerIndex}`, address, domain }));
    });
    if (entries.length > 32) gaps.push({ sourceId: observed.rootPartId, reason: 'recipient_comparison_limit' });
    recipients.set(observed.id, { entries: entries.slice(0, 32), incomplete: fields.some(({ result }) => result.kind !== 'parsed') });

    for (const subject of observed.subjects) {
      text.push({ sourceId: `${observed.rootPartId}/header${subject.headerIndex}`, field: 'subject',
        context: observed.id === 'message' ? 'unmarked' : 'embedded_message', unicode: inspectDefaultIgnorables(subject.text) });
    }
  }

  function inspectLink(original: string, { id, context, messageId }: Pick<HostObservation, 'id' | 'context' | 'messageId'>,
    anchorText: typeof links[number]['anchorText'], parsed?: URL) {
    if (links.length >= 512) {
      if (!gaps.some(({ reason }) => reason === 'link_inspection_limit')) gaps.push({ sourceId: 'message', reason: 'link_inspection_limit' });
      return;
    }

    const url = parsed ?? URL.parse(original, original.trimStart().startsWith('//') ? 'https://relative.invalid' : undefined);
    if (!url || !['https:', 'http:'].includes(url.protocol)) return;
    const recipient = recipients.get(messageId);
    const result = inspectSignInLink({ original, url, referenceIdentities: recipient?.entries ?? [] });
    if (result.hintsOmitted) gaps.push({ sourceId: id, reason: 'login_hint_limit' });
    if (result.signIn.kind === 'microsoft_oauth' && result.signIn.scopesOmitted) gaps.push({ sourceId: id, reason: 'oauth_scope_limit' });

    if (context === 'unmarked') {
      if (result.recipientComparison === 'unavailable') gaps.push({ sourceId: id, reason: 'recipient_comparison_unavailable' });

      if (result.recipientComparison === 'attempted' && recipient?.incomplete) {
        gaps.push({ sourceId: id, reason: 'recipient_comparison_incomplete' });
      }
    }
    links.push({ id, context, destination: { original, path: url.pathname, hostname: url.hostname, fragment: url.hash.slice(1), query: url.search.slice(1) }, anchorText, result });
  }

  function add(observation: Omit<HostObservation, 'host'>, host: string) {
    if (hosts.length >= 512) {
      if (!gaps.some(({ reason }) => reason === 'host_occurrence_limit')) gaps.push({ sourceId: 'message', reason: 'host_occurrence_limit' });
      return;
    }
    hosts.push({ ...observation, host });
  }

  for (const part of message.parts) {
    if (part.content.kind !== 'text') continue;

    if (part.contentType === 'text/html') {
      let result: EmailLinks;

      try { result = extractEmailLinks(part.content.text); }
      catch { gaps.push({ sourceId: part.id, reason: 'html_extraction_failed_or_limited' }); continue; }

      html.push({ sourceId: part.id, result });

      for (const [index, segment] of result.bodyText.entries()) {
        text.push({ sourceId: `${part.id}/html-text${index}`, field: 'html_body',
          context: part.messageId === 'message' ? segment.quoteContext : 'embedded_message',
          unicode: inspectDefaultIgnorables(segment.text) });
      }

      gaps.push({ sourceId: part.id, reason: 'html_quote_boundaries_heuristic' });

      for (const style of result.styles) {
        if (style.result.kind === 'unavailable') gaps.push({ sourceId: part.id, reason: style.result.reason });
        else if (style.result.parseErrors) gaps.push({ sourceId: part.id, reason: 'css_parse_recovery' });
      }

      for (const reason of result.coverage.limits) gaps.push({ sourceId: part.id, reason });

      for (const [feature, count] of Object.entries(result.coverage.unsupported)) {
        if (count) gaps.push({ sourceId: part.id, reason: `unsupported_html_${feature}:${count}` });
      }

      for (const occurrence of result.occurrences) {
        const { reference } = occurrence;
        const id = `${part.id}/html${occurrence.id}`;

        if ((reference.kind !== 'web' && reference.kind !== 'scheme_relative') || !reference.hostname) {
          gaps.push({ sourceId: id, reason: `unresolved_reference:${reference.kind}:${occurrence.kind}` });
          continue;
        }

        const context = part.messageId === 'message' ? occurrence.quoteContext : 'embedded_message';
        const observation: Omit<HostObservation, 'host'> = {
          id, sourceId: part.id, messageId: part.messageId, role: occurrence.kind === 'image' ? 'image' : 'action', context,
          enclosingActionId: occurrence.kind === 'image' && occurrence.enclosingAnchorId !== null ? `${part.id}/html${occurrence.enclosingAnchorId}` : null,
        };
        if (occurrence.kind === 'image' && occurrence.alt) names.push({ sourceId: id, value: occurrence.alt, context });
        add(observation, reference.hostname);

        if (reference.value !== null && occurrence.kind === 'anchor') {
          inspectLink(reference.value, observation, { text: occurrence.text, truncated: occurrence.textTruncated });
        }
      }
    } else {
      // Recognize literal HTTP(S) references only.
      // Punctuation, altered URLs, and forwarded prose can still make their boundaries ambiguous.
      text.push({ sourceId: part.id, field: 'plain_body', context: part.messageId === 'message' ? 'unmarked' : 'embedded_message', unicode: inspectDefaultIgnorables(part.content.text) });
      let count = 0;

      for (const match of part.content.text.matchAll(/https?:\/\/[^\s<>"']+/giu)) {
        if (count++ >= 200) { gaps.push({ sourceId: part.id, reason: 'plain_link_limit' }); break; }
        const url = URL.parse(match[0]);
        if (!url || !url.hostname) { gaps.push({ sourceId: part.id, reason: 'invalid_plain_link' }); continue; }
        const lineStart = part.content.text.lastIndexOf('\n', match.index) + 1;
        let context: HostObservation['context'] = 'unmarked';
        if (/^\s*>/.test(part.content.text.slice(lineStart, match.index))) context = 'marked_quote';
        if (part.messageId !== 'message') context = 'embedded_message';
        const observation = { id: `${part.id}/text${match.index}`, sourceId: part.id, messageId: part.messageId,
          role: 'text-reference', context, enclosingActionId: null } as const;
        add(observation, url.hostname);
        inspectLink(match[0], observation, null, url);
      }

      gaps.push({ sourceId: part.id, reason: 'plain_text_link_and_quote_boundaries_heuristic' });
    }
  }

  for (const observed of message.messages) {
    const context = observed.id === 'message' ? 'unmarked' : 'embedded_message';

    for (const field of observed.addresses) {
      const sourceId = `${observed.rootPartId}/header${field.headerIndex}`;
      if (field.result.kind === 'null_reverse_path') continue;

      if (field.result.kind !== 'parsed') {
        const recipient = recipientFields.has(field.field);
        gaps.push({ sourceId, reason: recipient ? 'recipient_address_unparsed' : field.result.reason });
        continue;
      }

      const role = v.safeParse(senderRole, field.field);
      if (!role.success) continue;
      field.result.addresses.forEach((mailbox, index) => {
        add({ id: `${sourceId}/address${index}`, sourceId, messageId: observed.id, role: role.output, context, enclosingActionId: null }, mailbox.domain);
        if (field.field === 'from' && mailbox.name) names.push({ sourceId, value: mailbox.name, context });
      });
    }

    for (const field of observed.authentication) {
      const sourceId = `${observed.rootPartId}/header${field.headerIndex}`;
      if (field.result.kind !== 'reported_results') { gaps.push({ sourceId, reason: field.result.reason }); continue; }

      for (const [index, claim] of field.result.results.entries()) {
        if (claim.interpretation !== 'supported') { gaps.push({ sourceId, reason: 'unsupported_authentication_method_version' }); continue; }
        if (!['spf', 'dkim', 'dmarc'].includes(claim.method)) continue;

        for (const [propertyIndex, property] of claim.properties.entries()) {
          if (!['header.d', 'header.i', 'smtp.mailfrom', 'smtp.helo'].includes(`${property.type}.${property.name}`)) continue;
          const host = authenticationIdentity(property.rawValue);
          if (!host) { gaps.push({ sourceId, reason: 'invalid_authentication_identity' }); continue; }
          const role = property.type === 'smtp' && property.name === 'mailfrom' ? 'mail-from' : 'authentication';
          add({ id: `${sourceId}/claim${index}/property${propertyIndex}`, sourceId, messageId: observed.id, role, context, enclosingActionId: null }, host);
        }
      }
    }

    for (const field of observed.signatures) {
      const sourceId = `${observed.rootPartId}/header${field.headerIndex}`;

      if (field.result.kind !== 'signature_tags' || field.result.duplicateTags.length) {
        gaps.push({ sourceId, reason: 'unusable_signature_tags' }); continue;
      }

      const domain = field.result.tags.find(({ name }) => name === 'd')?.value;
      if (domain) add({ id: `${sourceId}/d`, sourceId, messageId: observed.id, role: 'signature', context, enclosingActionId: null }, domain);
    }
  }

  return { hosts, html, names, text, links, gaps };
}

// RFC 8601 property values are opaque until interpreted for a particular identity.
export function authenticationIdentity(raw: string): string | null {
  const domain = v.safeParse(observedDomainSchema, raw);
  if (domain.success) return domain.output;
  let mailbox = raw;
  if (raw.startsWith('@')) mailbox = `identity${raw}`;
  let parsed: ReturnType<typeof addresses.parseOneAddress>;

  try { parsed = addresses.parseOneAddress(mailbox); }
  catch { return null; }

  if (!parsed || parsed.type !== 'mailbox') return null;
  const validated = v.safeParse(observedDomainSchema, parsed.domain);
  if (validated.success) return validated.output;
  return null;
}

export function normalizeDnsName(name: string) {
  return name.toLowerCase().replace(/\.$/, '');
}

// Registration lookups need the public registration domain. For paypal.github.io, that is github.io.
// compareDomains includes private suffixes because it compares the tenant's name instead.
export function classifyHost(input: string) {
  const ip = v.safeParse(ipAddressSchema, input.replace(/^\[|\]$/g, ''));
  if (ip.success) return { kind: 'ip_literal', address: ip.output } as const;
  const host = v.safeParse(observedDomainSchema, normalizeDnsName(input));
  if (!host.success) return { kind: 'invalid_host' } as const;
  const parsed = parseDomain(host.output, { allowPrivateDomains: false });
  const registration = v.safeParse(domainSchema, parsed.domain);

  if (!parsed.isIcann || !registration.success || host.output === 'home.arpa' || host.output.endsWith('.home.arpa')) {
    return { kind: 'unknown_or_special_suffix', host: host.output } as const;
  }

  return { kind: 'dns', host: host.output, registration: registration.output } as const;
}
