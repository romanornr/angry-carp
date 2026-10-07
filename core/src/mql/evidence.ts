/**
 * Projects existing extraction into the engine's versioned compatibility view.
 * This does not replace ParsedMessage or claim identical Sublime extraction.
 * Original source IDs survive projection; unknown extraction is not MQL null.
 * See mql/README.md for the protocol and documented mapping differences.
 */
import { classifyHost, type observeMessage } from '../email-analysis/observations.ts';
import type { ParsedMessage } from '../email-analysis/parse-message.ts';
import type { MqlEvidence, EvidenceField, DecodedQuery } from './protocol.ts';
import { findPlainTextLinks } from './sublime-plain-links.ts';
import { findHtmlLinks } from './sublime-html-links.ts';

const maxStringBytes = 256 * 1024;
const maxQueryStringBytes = 16 * 1024;

export type MessageDirection = 'inbound' | 'outbound' | 'unknown';

export function projectMqlEvidence({ message, observations, direction }: {
  message: ParsedMessage; observations: ReturnType<typeof observeMessage>; direction: MessageDirection;
}): MqlEvidence {
  const fields: MqlEvidence['fields'] = {
    'recipients.to[0].email.email': { state: 'unavailable', reason: 'recipient_unavailable' },
    'recipients.to[0].email.domain.valid': { state: 'unavailable', reason: 'recipient_unavailable' },
    'type.inbound': { state: 'unavailable', reason: 'direction_not_supplied' },
    'sender.display_name': { state: 'unavailable', reason: 'sender_unavailable' },
    'sender.email.domain.domain': { state: 'unavailable', reason: 'sender_unavailable' },
    'sender.email.domain.root_domain': { state: 'unavailable', reason: 'sender_unavailable' },
    'subject.base': { state: 'unavailable', reason: 'subject_unavailable' },
    'body.html.raw': { state: 'unavailable', reason: 'body_extraction_incomplete' },
    'body.links': { state: 'unavailable', reason: 'body_extraction_incomplete' },
  };
  if (direction !== 'unknown') fields['type.inbound'] = { state: 'present', value: direction === 'inbound', evidence_ids: ['operator/direction'] };
  const root = message.messages.find(({ id }) => id === 'message');
  const from = root?.addresses.filter(({ field }) => field === 'from') ?? [];

  if (root && from.length === 0) {
    const absent = { state: 'absent', evidence_ids: [root.rootPartId] } satisfies EvidenceField<string>;
    fields['sender.display_name'] = absent;
    fields['sender.email.domain.domain'] = absent;
    fields['sender.email.domain.root_domain'] = absent;
  } else if (root && from.length === 1 && from[0].result.kind === 'parsed' && from[0].result.addresses.length === 1) {
    const mailbox = from[0].result.addresses[0];
    const id = `${root.rootPartId}/header${from[0].headerIndex}`;
    const domain = classifyHost(mailbox.domain);
    fields['sender.display_name'] = stringField(mailbox.name, id);

    // The existing address parser retains encoded words; do not match their encoded spelling.
    if (mailbox.name && (/=\?/.test(mailbox.name) || /[^\x20-\x7e]/.test(mailbox.name))) {
      fields['sender.display_name'] = { state: 'unavailable', reason: 'display_name_decoding_unavailable' };
    }

    if (domain.kind === 'dns' || domain.kind === 'unknown_or_special_suffix') fields['sender.email.domain.domain'] = stringField(domain.host, id);
    if (domain.kind === 'dns') fields['sender.email.domain.root_domain'] = stringField(domain.registration, id);
  }

  const to = root?.addresses.filter(({ field }) => field === 'to') ?? [];

  if (root && to.length === 0) {
    fields['recipients.to[0].email.email'] = { state: 'absent', evidence_ids: [root.rootPartId] };
    fields['recipients.to[0].email.domain.valid'] = { state: 'absent', evidence_ids: [root.rootPartId] };
  } else if (root && to.length === 1 && to[0].result.kind === 'parsed' && to[0].result.addresses.length > 0) {
    const first = to[0].result.addresses[0];
    const id = `${root.rootPartId}/header${to[0].headerIndex}`;
    const domain = classifyHost(first.domain);

    // Sublime lowercases the full address. Keep malformed or unusual mailbox
    // syntax unavailable when our parser has not established equivalent output.
    // Reference fixtures: mql/testdata/wordpress/extraction-reference.json.
    if (!first.domain.endsWith('.') && /^[^"\\\s]+@[^\s]+$/u.test(first.address) && domain.kind === 'dns') {
      fields['recipients.to[0].email.email'] = stringField(first.address.toLowerCase(), id);
      fields['recipients.to[0].email.domain.valid'] = { state: 'present', value: true, evidence_ids: [id] };
    }
  }

  const subjects = root?.subjects ?? [];
  if (root && subjects.length === 1 && subjects[0]) fields['subject.base'] = subjectBase(subjects[0].text, `${root.rootPartId}/header${subjects[0].headerIndex}`);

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
  if (html.length === 0) fields['body.html.raw'] = { state: 'absent', evidence_ids: [root?.rootPartId ?? 'message'] };
  else if (html.length === 1 && only?.content.kind === 'text') fields['body.html.raw'] = stringField(only.content.text, only.id);
  else fields['body.html.raw'] = { state: 'unavailable', reason: 'html_part_selection_unverified' };

  if (!incomplete) {
    fields['body.links'] = { state: 'present', value: [...htmlLinks.map(({ id, link }) => htmlLinkFields(link, id)),
      ...plainLinks.map(({ id, link }) => plainLinkFields(link, id))], evidence_ids: [root?.rootPartId ?? 'message'] };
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

  for (const [rawKey, rawValue] of new URLSearchParams(query)) {
    if (rawKey.includes('\0')) return { state: 'unavailable', reason: 'query_key_decoding_unavailable' };
    const key = rawKey;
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

// The query exactly as written, without "?" or fragment. Sublime reports none as null.
function rawQueryField(original: string, id: string): EvidenceField<string> {
  const beforeFragment = original.split('#', 1)[0] ?? '';
  const start = beforeFragment.indexOf('?');
  if (start === -1) return { state: 'absent', evidence_ids: [id] };
  const query = beforeFragment.slice(start + 1);
  if (query === '') return { state: 'unavailable', reason: 'empty_query_unverified' };

  return stringField(query, id);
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

function htmlLinkFields(link: ReturnType<typeof findHtmlLinks>['links'][number], id: string): Link {
  const absent = { state: 'absent', evidence_ids: [id] } satisfies EvidenceField<string>;
  const fields: Link['fields'] = { 'href_url.url': stringField(link.url, id), 'href_url.domain.domain': absent,
    'href_url.domain.root_domain': absent, 'href_url.path': absent, 'href_url.query_params': absent,
    'href_url.query_params_decoded': absent, 'href_url.fragment': absent, 'display_text': displayTextField(link.anchorText, id) };

  switch (link.kind) {
    case 'web': {
      const url = URL.parse(link.url);
      if (!url) throw new Error('HTML web link could not be parsed');
      fields['href_url.domain.domain'] = stringField(url.hostname, id);
      fields['href_url.domain.root_domain'] = rootDomainField(url.hostname, id);
      fields['href_url.path'] = stringField(url.pathname, id);
      fields['href_url.query_params'] = rawQueryField(link.url, id);
      fields['href_url.query_params_decoded'] = queryField(url.search.slice(1), id);
      fields['href_url.fragment'] = fragmentField(url.hash.slice(1), id);
      break;
    }
    case 'mailto': {
      const beforeFragment = link.url.split('#', 1)[0] ?? '';
      const queryStart = beforeFragment.indexOf('?');
      const fragmentStart = link.url.indexOf('#');
      fields['href_url.query_params'] = rawQueryField(link.url, id);
      if (queryStart !== -1) fields['href_url.query_params_decoded'] = queryField(beforeFragment.slice(queryStart + 1), id);
      if (fragmentStart !== -1) fields['href_url.fragment'] = fragmentField(link.url.slice(fragmentStart + 1), id);
      break;
    }
    case 'opaque':
      break;
    case 'unverified': {
      const unavailable = { state: 'unavailable', reason: 'html_link_fields_unverified' } satisfies EvidenceField<string>;
      fields['href_url.domain.domain'] = unavailable;
      fields['href_url.domain.root_domain'] = unavailable;
      fields['href_url.path'] = unavailable;
      fields['href_url.query_params'] = unavailable;
      fields['href_url.query_params_decoded'] = unavailable;
      fields['href_url.fragment'] = unavailable;
      break;
    }
    default: {
      const exhaustive: never = link.kind;
      return exhaustive;
    }
  }

  return { evidence_id: id, fields };
}

// Sublime reports path, query and fragment as null when the plain-text link has none, and for email addresses.
function plainLinkFields(link: ReturnType<typeof findPlainTextLinks>['links'][number], id: string): Link {
  const absent = { state: 'absent', evidence_ids: [id] } satisfies EvidenceField<string>;

  if (link.kind === 'mailto') {
    return { evidence_id: id, fields: { 'href_url.url': stringField(link.text, id), 'href_url.domain.domain': stringField(link.domain, id),
      'href_url.domain.root_domain': rootDomainField(link.domain, id), 'href_url.path': absent, 'href_url.fragment': absent,
      'href_url.query_params': absent, 'href_url.query_params_decoded': { state: 'absent', evidence_ids: [id] }, 'display_text': absent } };
  }

  const url = URL.parse(/^https?:\/\//u.test(link.text) ? link.text : `http://${link.text}`);
  const unavailable = { state: 'unavailable', reason: 'plain_link_parse_failed' } as const;
  if (!url) return { evidence_id: id, fields: { 'href_url.url': stringField(link.text, id), 'href_url.domain.domain': unavailable, 'href_url.domain.root_domain': unavailable,
    'href_url.path': unavailable, 'href_url.fragment': unavailable, 'href_url.query_params': unavailable, 'href_url.query_params_decoded': unavailable, 'display_text': absent } };

  const afterHost = link.text.replace(/^https?:\/\//u, '').replace(/^[^/?#]*/u, '');

  return { evidence_id: id, fields: {
    'href_url.url': stringField(link.text, id),
    'href_url.domain.domain': stringField(url.hostname, id),
    'href_url.domain.root_domain': rootDomainField(url.hostname, id),
    'href_url.path': afterHost.startsWith('/') ? stringField(url.pathname, id) : absent,
    'href_url.fragment': fragmentField(url.hash.slice(1), id),
    'href_url.query_params': rawQueryField(link.text, id),
    'href_url.query_params_decoded': queryField(url.search.slice(1), id),
    'display_text': absent,
  } };
}
