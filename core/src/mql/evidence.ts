/**
 * Projects existing extraction into the engine's versioned compatibility view.
 * This does not replace ParsedMessage or claim identical Sublime extraction.
 * Original source IDs survive projection; unknown extraction is not MQL null.
 * See mql/README.md for the protocol and documented mapping differences.
 */
import { classifyHost, type observeMessage } from '../email-analysis/observations.ts';
import type { ParsedMessage } from '../email-analysis/parse-message.ts';
import type { MqlEvidence, EvidenceField, DecodedQuery } from './protocol.ts';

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

  const excluded = new Set(message.parts.filter(part => part.messageId !== 'message' || part.contentType === 'message/rfc822' || part.disposition === 'attachment' || part.filename).map(part => part.id));

  // Parts retain parser order, with MIME parents before children.
  for (const part of message.parts) if (part.parentId && excluded.has(part.parentId)) excluded.add(part.id);

  const bodyParts = message.parts.filter(part => !excluded.has(part.id));
  const bodyIds = new Set(bodyParts.map(({ id }) => id));
  const relevantGap = observations.gaps.some(({ sourceId, reason }) =>
    (bodyIds.has(sourceId) || sourceId === 'message' || [...bodyIds].some(id => sourceId.startsWith(`${id}/`)))
    && (['html_extraction_failed_or_limited', 'plain_link_limit', 'invalid_plain_link', 'link_inspection_limit', 'host_occurrence_limit',
      'node_limit', 'occurrence_limit', 'reference_limit', 'flowed_text_not_reassembled'].includes(reason)
      || /^unsupported_html_(svg|template|foreign|otherUrlAttribute|form):/.test(reason)
      || (reason.startsWith('unresolved_reference:') && reason.endsWith(':anchor'))));
  const incomplete = bodyParts.some(part => part.content.kind === 'unavailable') || relevantGap;

  if (!incomplete) {
    const links: Extract<MqlEvidence['fields']['body.links'], { state: 'present' }>['value'] = observations.links.filter(link => link.context !== 'embedded_message'
      && [...bodyIds].some(id => link.id.startsWith(`${id}/`))).map(({ id, destination }) => ({ evidence_id: id, fields: {
        'href_url.fragment': fragmentField(destination.fragment, id),
        'href_url.query_params_decoded': queryField(destination.query, id),
        'href_url.url': stringField(destination.original, id),
        'href_url.path': stringField(destination.path, id),
        'href_url.domain.domain': stringField(destination.hostname, id),
      } }));
    fields['body.links'] = { state: 'present', value: links, evidence_ids: [root?.rootPartId ?? 'message'] };
  }

  return { version: 1, fields };
}

function stringField(value: string | null, id: string): EvidenceField<string> {
  if (value === null) return { state: 'absent', evidence_ids: [id] };
  if (Buffer.byteLength(value, 'utf8') > 16 * 1024) return { state: 'unavailable', reason: 'engine_string_limit' };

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
    if (count > 512 || Buffer.byteLength(key) > 16 * 1024 || Buffer.byteLength(value) > 16 * 1024) return { state: 'unavailable', reason: 'engine_query_limit' };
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
