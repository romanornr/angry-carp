/**
 * Projects existing extraction into the engine's versioned compatibility view.
 * This does not replace ParsedMessage or claim identical Sublime extraction.
 * Original source IDs survive projection; unknown extraction is not MQL null.
 * See mql/README.md for the protocol and documented mapping differences.
 */
import { classifyHost, type observeMessage } from '../email-analysis/observations.ts';
import type { ParsedMessage } from '../email-analysis/parse-message.ts';
import type { MqlEvidence, EvidenceField, DecodedQuery } from './protocol.ts';
import { findPlainTextLinks, type PlainTextLink } from './sublime-plain-links.ts';
import { findHtmlLinks } from './sublime-html-links.ts';

const maxStringBytes = 256 * 1024;
const maxQueryStringBytes = 16 * 1024;

export type MessageDirection = 'inbound' | 'outbound' | 'unknown';

export function projectMqlEvidence({ message, observations, direction }: {
  message: ParsedMessage; observations: ReturnType<typeof observeMessage>; direction: MessageDirection;
}): MqlEvidence {
  const root = message.messages.find(({ id }) => id === 'message');
  const rootId = root?.rootPartId ?? 'message';
  const from = root?.addresses.filter(({ field }) => field === 'from');
  const to = root?.addresses.filter(({ field }) => field === 'to');
  const subject = root?.subjects.length === 1 ? root.subjects[0] : undefined;
  const missingSender = (): Missing => from?.length === 0 ? { state: 'absent', evidence_ids: [rootId] } : { state: 'unavailable', reason: 'sender_unavailable' };
  const missingRecipient = (): Missing => to?.length === 0 ? { state: 'absent', evidence_ids: [rootId] } : { state: 'unavailable', reason: 'recipient_unavailable' };
  const fields: MqlEvidence['fields'] = {
    'recipients.to[0].email.email': missingRecipient(),
    'recipients.to[0].email.domain.valid': missingRecipient(),
    'type.inbound': direction === 'unknown' ? { state: 'unavailable', reason: 'direction_not_supplied' }
      : { state: 'present', value: direction === 'inbound', evidence_ids: ['operator/direction'] },
    'sender.display_name': missingSender(),
    'sender.email.domain.domain': missingSender(),
    'sender.email.domain.root_domain': missingSender(),
    'subject.base': subject ? subjectBase(subject.text, `${rootId}/header${subject.headerIndex}`) : { state: 'unavailable', reason: 'subject_unavailable' },
    'body.html.raw': { state: 'unavailable', reason: 'body_extraction_incomplete' },
    'body.links': { state: 'unavailable', reason: 'body_extraction_incomplete' },
  };

  if (from?.length === 1 && from[0].result.kind === 'parsed' && from[0].result.addresses.length === 1) {
    const mailbox = from[0].result.addresses[0];
    const id = `${rootId}/header${from[0].headerIndex}`;
    const domain = classifyHost(mailbox.domain);

    // Encoded words survive address parsing and must never match by encoded spelling.
    fields['sender.display_name'] = mailbox.name && (/=\?/.test(mailbox.name) || /[^\x20-\x7e]/.test(mailbox.name))
      ? { state: 'unavailable', reason: 'display_name_decoding_unavailable' } : stringField(mailbox.name, id);

    if (domain.kind === 'dns' || domain.kind === 'unknown_or_special_suffix') fields['sender.email.domain.domain'] = stringField(domain.host, id);
    if (domain.kind === 'dns') fields['sender.email.domain.root_domain'] = stringField(domain.registration, id);
  }

  if (to?.length === 1 && to[0].result.kind === 'parsed' && to[0].result.addresses.length > 0) {
    const first = to[0].result.addresses[0];
    const id = `${rootId}/header${to[0].headerIndex}`;
    const domain = classifyHost(first.domain);

    // Sublime lowercases the full address. Keep malformed or unusual mailbox
    // syntax unavailable when our parser has not established equivalent output.
    // Reference fixtures: mql/testdata/wordpress/extraction-reference.json.
    if (!first.domain.endsWith('.') && /^[^"\\\s]+@[^\s]+$/u.test(first.address) && domain.kind === 'dns') {
      fields['recipients.to[0].email.email'] = stringField(first.address.toLowerCase(), id);
      fields['recipients.to[0].email.domain.valid'] = { state: 'present', value: true, evidence_ids: [id] };
    }
  }

  const excluded = new Set(message.parts.filter(part => part.messageId !== 'message' || part.contentType === 'message/rfc822' || part.disposition === 'attachment' || part.filename).map(part => part.id));

  // Parts retain parser order, with MIME parents before children.
  for (const part of message.parts) if (part.parentId && excluded.has(part.parentId)) excluded.add(part.id);

  const bodyParts = message.parts.filter(part => !excluded.has(part.id));
  const bodyIds = new Set(bodyParts.map(({ id }) => id));

  // Plain-text links follow Sublime's extraction rules, separate from Angry Carp's own link observations.
  const plain = bodyParts.flatMap(part => (part.contentType === 'text/plain' && part.content.kind === 'text' ? [{ id: part.id, ...findPlainTextLinks(part.content.text) }] : []));
  const plainLinks = plain.flatMap(({ id, links }) => links.map(link => ({ id: `${id}/text${link.index}`, link })));
  const html = bodyParts.filter(part => part.contentType === 'text/html');
  const htmlParts = html.map(part => {
    const entry = observations.html.find(item => item.sourceId === part.id);
    if (!entry) return { id: part.id, links: [], uncertain: true };

    return { id: part.id, ...findHtmlLinks(entry.result) };
  });
  const htmlLinks = htmlParts.flatMap(({ id, links }) => links.map(link => ({ id: `${id}/html${link.occurrenceId}`, link })));
  const incomplete = bodyParts.some(part => part.content.kind === 'unavailable')
    || observations.gaps.some(({ sourceId, reason }) => bodyIds.has(sourceId) && reason === 'html_extraction_failed_or_limited')
    || htmlParts.some(({ uncertain }) => uncertain) || plain.some(({ uncertain }) => uncertain)
    || htmlLinks.length + plainLinks.length > 512;

  const [only] = html;
  if (html.length === 0) fields['body.html.raw'] = { state: 'absent', evidence_ids: [rootId] };
  else if (html.length === 1 && only.content.kind === 'text') fields['body.html.raw'] = stringField(only.content.text, only.id);
  else fields['body.html.raw'] = { state: 'unavailable', reason: 'html_part_selection_unverified' };

  if (!incomplete) {
    const value = [...htmlLinks, ...plainLinks].map(({ id, link }) => linkFields(link, id));
    fields['body.links'] = { state: 'present', value, evidence_ids: [rootId] };
  }

  return { version: 1, fields };
}

function stringField(value: string | null, id: string): EvidenceField<string> {
  if (value === null) return { state: 'absent', evidence_ids: [id] };
  if (Buffer.byteLength(value, 'utf8') > maxStringBytes) return { state: 'unavailable', reason: 'engine_string_limit' };

  return { state: 'present', value, evidence_ids: [id] };
}

/** WHATWG form decoding matches the reference's plus, escape, and duplicate-key cases. */
function queryField(query: string, id: string): EvidenceField<DecodedQuery> {
  const entries = new Map<string, string[]>();
  let count = 0;

  for (const [key, rawValue] of new URLSearchParams(query)) {
    if (key.includes('\0')) return { state: 'unavailable', reason: 'query_key_decoding_unavailable' };
    const value = rawValue.replaceAll('\0', '\ufffd');
    count++;
    if (count > 512 || Buffer.byteLength(key) > maxQueryStringBytes || Buffer.byteLength(value) > maxQueryStringBytes) return { state: 'unavailable', reason: 'engine_query_limit' };
    const values = entries.get(key);
    if (values) values.push(value);
    else entries.set(key, [value]);
  }

  return { state: 'present', value: [...entries].map(([key, values]) => ({ key, values })), evidence_ids: [id] };
}

/** Fragments decode once, preserve literal plus, and map invalid escapes to absence. */
function fragmentField(fragment: string, id: string): EvidenceField<string> {
  if (!fragment || /%(?![0-9a-f]{2})/i.test(fragment)) return { state: 'absent', evidence_ids: [id] };
  const encoded = fragment.replaceAll('+', '%2B').replaceAll('&', '%26');
  const decoded = new URLSearchParams(`value=${encoded}`).get('value');

  return stringField(decoded?.replaceAll('\0', '\ufffd') ?? null, id);
}

// Sublime strips leading reply and forward markers and [TAG] groups, then squeezes whitespace.
// Observed markers only (mql/testdata/fields). An unobserved marker such as "SV:" stays unavailable.
function subjectBase(subject: string, id: string): EvidenceField<string> {
  let base = subject.trim();

  for (let previous = ''; previous !== base;) {
    previous = base;
    base = base.replace(/^(?:\[[^\]]*\]|(?:re|fwd?|aw|wg)\s*:)\s*/iu, '');
  }

  base = base.replace(/\s+/gu, ' ');
  if (/^[\p{L}]{1,5}(?:\[\d+\])?\s*:/u.test(base)) return { state: 'unavailable', reason: 'subject_prefix_unverified' };

  return stringField(base, id);
}

// Registrable domain of the link host. Sublime reports none for an IP address host.
function rootDomainField(hostname: string, id: string): EvidenceField<string> {
  const host = classifyHost(hostname);
  if (host.kind === 'dns') return stringField(host.registration, id);
  if (host.kind === 'ip_literal') return { state: 'absent', evidence_ids: [id] };

  return { state: 'unavailable', reason: 'root_domain_unverified' };
}

// Anchor text with whitespace squeezed. Sublime reports none for plain-text links,
// image-only anchors and text that is itself a URL with a scheme.
function displayTextField(anchor: { text: string; truncated: boolean } | null, id: string): EvidenceField<string> {
  if (anchor === null) return { state: 'absent', evidence_ids: [id] };
  if (anchor.truncated) return { state: 'unavailable', reason: 'display_text_truncated' };
  const text = anchor.text.replace(/\s+/gu, ' ').trim();
  if (text === '' || /^https?:\/\//iu.test(text)) return { state: 'absent', evidence_ids: [id] };
  if (/^(?:www\.)?[\p{L}\d-]+(?:\.[\p{L}\d-]+)+(?:[/?#]\S*)?$/u.test(text)) return { state: 'unavailable', reason: 'display_text_url_form_unverified' };

  return stringField(text, id);
}

type Link = Extract<MqlEvidence['fields']['body.links'], { state: 'present' }>['value'][number];

type HtmlLink = ReturnType<typeof findHtmlLinks>['links'][number];
type Missing = Exclude<EvidenceField<string>, { state: 'present' }>;

function linkFields(link: HtmlLink | PlainTextLink, id: string): Link {
  const html = 'url' in link;
  const original = html ? link.url : link.text;
  let missing: Missing = { state: 'absent', evidence_ids: [id] };
  let url: URL | null = null;

  switch (link.kind) {
    case 'web':
      url = URL.parse(html || /^https?:\/\//u.test(original) ? original : `http://${original}`);

      if (!url) {
        if (html) throw new Error('HTML web link could not be parsed');
        missing = { state: 'unavailable', reason: 'plain_link_parse_failed' };
      }
      break;
    case 'unverified':
      missing = { state: 'unavailable', reason: 'html_link_fields_unverified' };
      break;
    case 'mailto':
    case 'opaque':
      break;
    default:
      return link satisfies never;
  }

  const host = url?.hostname ?? ('domain' in link ? link.domain : null);
  const query: Pick<Link['fields'], 'href_url.query_params' | 'href_url.query_params_decoded'> = {
    'href_url.query_params': missing, 'href_url.query_params_decoded': missing,
  };
  const fragment: Pick<Link['fields'], 'href_url.fragment'> = { 'href_url.fragment': missing };

  if (url || (html && link.kind === 'mailto')) {
    const beforeFragment = original.split('#', 1)[0] ?? '';
    const start = beforeFragment.indexOf('?');
    const raw = start === -1 ? null : beforeFragment.slice(start + 1);
    query['href_url.query_params'] = raw === '' ? { state: 'unavailable', reason: 'empty_query_unverified' } : stringField(raw, id);
    const search = url ? url.search.slice(1) : raw;
    if (search !== null) query['href_url.query_params_decoded'] = queryField(search, id);
    const hash = url ? url.hash.slice(1) : original.slice(beforeFragment.length + 1);
    fragment['href_url.fragment'] = fragmentField(hash, id);
  }

  // Plain text without an explicit slash has no path, even when URL supplies one.
  const hasPath = html || original.replace(/^https?:\/\//u, '').replace(/^[^/?#]*/u, '').startsWith('/');

  return { evidence_id: id, fields: {
    'href_url.url': stringField(original, id),
    'href_url.domain.domain': host === null ? missing : stringField(host, id),
    'href_url.domain.root_domain': host === null ? missing : rootDomainField(host, id),
    'href_url.path': url && hasPath ? stringField(url.pathname, id) : missing,

    // Preserve each source's field order in the serialized evidence.
    ...html ? { ...query, ...fragment } : { ...fragment, ...query },
    'display_text': displayTextField(html ? link.anchorText : null, id),
  } };
}
