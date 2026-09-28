import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as v from 'valibot';
import { parseMessage } from '../email-analysis/parse-message.ts';
import { observeMessage } from '../email-analysis/observations.ts';
import { projectMqlEvidence, type MessageDirection } from './evidence.ts';

async function project(source: string, direction: MessageDirection = 'unknown') {
  const parsed = await parseMessage(Buffer.from(source), AbortSignal.timeout(5000));
  assert.equal(parsed.kind, 'parsed');
  if (parsed.kind !== 'parsed') assert.fail('Expected parsed message');

  return projectMqlEvidence({ message: parsed.message, observations: observeMessage(parsed.message), direction });
}

test('projection preserves top-level sender and link evidence, including quotes, without trusting headers for direction', async () => {
  const input = await project('From: Person <sender@mail.example.com>\r\nReturn-Path: <other@different.com>\r\n' +
    'Content-Type: text/html\r\n\r\n<style>a{color:red}</style><blockquote><a href="https://target.example.com/redirect/redirect/?secret=1">https://different.com</a></blockquote><img src="https://image.example.com/tracker">');
  assert.deepEqual(input.fields['type.inbound'], { state: 'unavailable', reason: 'direction_not_supplied' });
  assert.deepEqual(input.fields['sender.display_name'], { state: 'present', value: 'Person', evidence_ids: ['message/p0/header0'] });
  assert.deepEqual(input.fields['sender.email.domain.root_domain'], { state: 'present', value: 'example.com', evidence_ids: ['message/p0/header0'] });
  assert.deepEqual(input.fields['body.links'], { state: 'present', evidence_ids: ['message/p0'], value: [{ evidence_id: 'message/p0/html0', fields: {
    'href_url.fragment': { state: 'absent', evidence_ids: ['message/p0/html0'] },
    'href_url.query_params_decoded': { state: 'present', value: [{ key: 'secret', values: ['1'] }], evidence_ids: ['message/p0/html0'] },
    'href_url.url': { state: 'present', value: 'https://target.example.com/redirect/redirect/?secret=1', evidence_ids: ['message/p0/html0'] },
    'href_url.path': { state: 'present', value: '/redirect/redirect/', evidence_ids: ['message/p0/html0'] },
    'href_url.domain.domain': { state: 'present', value: 'target.example.com', evidence_ids: ['message/p0/html0'] },
  } }] });
});

test('absent sender, ambiguous headers, encoded display names, and outbound direction stay distinct', async () => {
  const absent = await project('Subject: no sender\r\n\r\nHello', 'outbound');
  assert.deepEqual(absent.fields['sender.display_name'], { state: 'absent', evidence_ids: ['message/p0'] });
  assert.deepEqual(absent.fields['body.links'], { state: 'present', value: [], evidence_ids: ['message/p0'] });
  assert.deepEqual(absent.fields['type.inbound'], { state: 'present', value: false, evidence_ids: ['operator/direction'] });

  for (const from of ['From: A <a@example.com>\r\nFrom: B <b@example.com>', 'From: A <a@example.com>, B <b@example.com>', 'From: malformed']) {
    const input = await project(from + '\r\n\r\nHello');
    assert.deepEqual(input.fields['sender.display_name'], { state: 'unavailable', reason: 'sender_unavailable' });
  }

  const encoded = await project('From: =?UTF-8?B?UmlwcGxl?= <a@example.com>\r\n\r\nHello');
  assert.deepEqual(encoded.fields['sender.display_name'], { state: 'unavailable', reason: 'display_name_decoding_unavailable' });
});

test('truncated or unresolved link extraction is unavailable, not an empty list', async () => {
  for (const body of ['<a href="/relative">link</a>', '<template><a href="https://example.com/">link</a></template>', '<a href="https://example.com/">link</a>'.repeat(201)]) {
    const input = await project('Subject: limits\r\nContent-Type: text/html\r\n\r\n' + body);
    assert.deepEqual(input.fields['body.links'], { state: 'unavailable', reason: 'body_extraction_incomplete' });
  }
});

test('embedded messages do not become top-level links or sender evidence', async () => {
  const input = await project('From: Outer <a@example.com>\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n' +
    '--b\r\nContent-Type: text/plain\r\n\r\nHello\r\n--b\r\nContent-Type: message/rfc822\r\n\r\n' +
    'From: Inner <b@different.com>\r\n\r\nhttps://example.com/redirect/redirect/\r\n--b--');
  assert.deepEqual(input.fields['body.links'], { state: 'present', value: [], evidence_ids: ['message/p0'] });
  assert.deepEqual(input.fields['sender.display_name'], { state: 'present', value: 'Outer', evidence_ids: ['message/p0/header0'] });
});

test('unreadable and unresolved embedded messages do not suppress an extracted top-level link', async () => {
  for (const inner of ['Content-Transfer-Encoding: bogus\r\n\r\nunreadable', '\r\nFrom: Inner <b@example.com>\r\nContent-Type: text/html\r\n\r\n<a href="/relative">inner link</a>']) {
    const input = await project('From: Outer <a@example.com>\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n' +
      '--b\r\nContent-Type: text/plain\r\n\r\nhttps://example.com/redirect/redirect/\r\n--b\r\nContent-Type: message/rfc822\r\n' + inner + '\r\n--b--');
    const links = input.fields['body.links'];
    if (links.state !== 'present') assert.fail(JSON.stringify(links));
    assert.equal(links.value.length, 1);
    assert.deepEqual(links.value[0].fields['href_url.path'], { state: 'present', value: '/redirect/redirect/', evidence_ids: ['message/p1/text0'] });
  }
});

test('fragment and query projection agrees with synthetic upstream decoding cases', async () => {
  const reference = v.parse(v.object({ urls: v.array(v.strictObject({ url: v.string(), fragment: v.nullable(v.string()),
    query: v.array(v.strictObject({ key: v.string(), values: v.array(v.string()) })) })) }),
  JSON.parse(await readFile(new URL('../../../mql/testdata/wordpress/extraction-reference.json', import.meta.url), 'utf8')));

  for (const fixture of reference.urls) {
    const escaped = fixture.url.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    const input = await project(`From: sender@example.org\r\nTo: alex@example.com\r\nContent-Type: text/html\r\n\r\n<a href="${escaped}">Synthetic</a>`);
    const links = input.fields['body.links'];
    if (links.state !== 'present' || links.value.length !== 1) assert.fail(fixture.url);
    const fields = links.value[0].fields;
    const fragment = fields['href_url.fragment'];
    assert.deepEqual(fragment, fixture.fragment === null
      ? { state: 'absent', evidence_ids: ['message/p0/html0'] }
      : { state: 'present', value: fixture.fragment, evidence_ids: ['message/p0/html0'] }, fixture.url);
    const query = fields['href_url.query_params_decoded'];
    if (query.state !== 'present') assert.fail(fixture.url);
    assert.deepEqual(query.value.toSorted((a, b) => a.key.localeCompare(b.key)), fixture.query.toSorted((a, b) => a.key.localeCompare(b.key)), fixture.url);
  }
});

test('first To recipient is normalized without substituting later or ambiguous headers', async () => {
  const first = await project('To: FIRST@EXAMPLE.COM, second@example.org\r\n\r\nHello');
  assert.deepEqual(first.fields['recipients.to[0].email.email'], { state: 'present', value: 'first@example.com', evidence_ids: ['message/p0/header0'] });
  assert.deepEqual(first.fields['recipients.to[0].email.domain.valid'], { state: 'present', value: true, evidence_ids: ['message/p0/header0'] });
  const absent = await project('Subject: No recipient\r\n\r\nHello');
  assert.deepEqual(absent.fields['recipients.to[0].email.email'], { state: 'absent', evidence_ids: ['message/p0'] });

  for (const to of ['To: malformed', 'To: first@example.invalid', 'To: first@example.com.', 'To: first@example.com\r\nTo: second@example.org']) {
    const input = await project(`${to}\r\n\r\nHello`);
    assert.deepEqual(input.fields['recipients.to[0].email.domain.valid'], { state: 'unavailable', reason: 'recipient_unavailable' }, to);
  }
});

test('query resource limits and unsupported key decoding remain unavailable', async () => {
  for (const query of ['x=1&'.repeat(513), '%00=x']) {
    const input = await project(`Content-Type: text/html\r\n\r\n<a href="https://example.com/?${query}">Synthetic</a>`);
    const links = input.fields['body.links'];
    if (links.state !== 'present') assert.fail('Expected extracted link');
    assert.deepEqual(links.value[0].fields['href_url.query_params_decoded'], { state: 'unavailable',
      reason: query.startsWith('%00') ? 'query_key_decoding_unavailable' : 'engine_query_limit' });
  }
});
