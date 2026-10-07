import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as v from 'valibot';
import { parseMessage } from '../email-analysis/parse-message.ts';
import { observeMessage } from '../email-analysis/observations.ts';
import { projectMqlEvidence, type MessageDirection } from './evidence.ts';
import type { MqlEvidence } from './protocol.ts';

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
    'href_url.query_params': { state: 'present', value: 'secret=1', evidence_ids: ['message/p0/html0'] },
    'href_url.domain.root_domain': { state: 'present', value: 'example.com', evidence_ids: ['message/p0/html0'] },
    'display_text': { state: 'absent', evidence_ids: ['message/p0/html0'] },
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
  for (const body of ['<template><a href="https://example.com/">link</a></template>', '<a href="https://example.com/">link</a>'.repeat(201)]) {
    const input = await project('Subject: limits\r\nContent-Type: text/html\r\n\r\n' + body);
    assert.deepEqual(input.fields['body.links'], { state: 'unavailable', reason: 'body_extraction_incomplete' });
  }

  const relative = await project('Content-Type: text/html\r\n\r\n<a href="/relative">link</a>');
  const links = relative.fields['body.links'];
  if (links.state !== 'present') assert.fail('Expected listed relative link');
  assert.equal(links.value.length, 1);
  assert.deepEqual(links.value[0].fields['href_url.url'], { state: 'present', value: '/relative', evidence_ids: ['message/p0/html0'] });

  for (const [path, field] of Object.entries(links.value[0].fields)) {
    if (path === 'href_url.url' || path === 'display_text') continue;
    assert.deepEqual(field, { state: 'unavailable', reason: 'html_link_fields_unverified' });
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

test('subject base, HTML source and link fields reproduce the synthetic upstream observations', async () => {
  const nullableString = v.nullable(v.string());
  const reference = v.parse(v.object({ cases: v.array(v.strictObject({ name: v.string(), eml: v.string(), subject_base: nullableString, html_raw: nullableString,
    links: v.array(v.strictObject({ url: v.string(), display_text: nullableString, query_params: nullableString, root_domain: nullableString })) })) }),
  JSON.parse(await readFile(new URL('../../../mql/testdata/fields/first-batch-reference.json', import.meta.url), 'utf8')));
  const valueOf = (field: { state: string; value?: unknown }) => (field.state === 'present' ? field.value : field.state === 'absent' ? null : `unavailable:${field.state}`);

  for (const fixture of reference.cases) {
    const input = await project(fixture.eml);
    assert.equal(valueOf(input.fields['subject.base']), fixture.subject_base, `${fixture.name} subject.base`);
    assert.equal(valueOf(input.fields['body.html.raw']), fixture.html_raw, `${fixture.name} body.html.raw`);
    const links = input.fields['body.links'];

    if (links.state !== 'present') assert.fail(`${fixture.name} links`);

    for (const expected of fixture.links) {
      const link: (typeof links.value)[number] | undefined = links.value.find(({ fields }) => valueOf(fields['href_url.url']) === expected.url);
      if (!link) assert.fail(`${fixture.name} missing ${expected.url}`);
      assert.equal(valueOf(link.fields.display_text), expected.display_text, `${fixture.name} ${expected.url} display_text`);
      assert.equal(valueOf(link.fields['href_url.query_params']), expected.query_params, `${fixture.name} ${expected.url} query_params`);
      assert.equal(valueOf(link.fields['href_url.domain.root_domain']), expected.root_domain, `${fixture.name} ${expected.url} root_domain`);
    }
  }
});

test('unobserved subject markers and URL-shaped link text stay unavailable', async () => {
  const input = await project('From: a@example.org\r\nSubject: SV: Faktura\r\nContent-Type: text/html\r\n\r\n<a href="https://example.com/">example.com/login</a>');
  assert.deepEqual(input.fields['subject.base'], { state: 'unavailable', reason: 'subject_prefix_unverified' });
  const links = input.fields['body.links'];
  if (links.state !== 'present') assert.fail('links');
  assert.deepEqual(links.value[0]?.fields.display_text, { state: 'unavailable', reason: 'display_text_url_form_unverified' });
});

test('plain-text links follow upstream extraction, including scheme-less hosts and email addresses', async () => {
  const input = await project('From: a@example.org\r\nContent-Type: text/plain\r\n\r\nVisit www.example.com, see d.example.co.uk/login?x=1 or ftp://j.example.com/f and write g@Example.com\r\n');
  const links = input.fields['body.links'];
  if (links.state !== 'present') assert.fail(JSON.stringify(links));
  const shown = links.value.map(({ fields }) => [fields['href_url.url'], fields['href_url.domain.root_domain'], fields['href_url.path']].map(field => (field.state === 'present' ? field.value : field.state)));
  assert.deepEqual(shown, [
    ['www.example.com', 'example.com', 'absent'],
    ['d.example.co.uk/login?x=1', 'example.co.uk', '/login'],
    ['j.example.com/f', 'example.com', '/f'],
    ['g@Example.com', 'example.com', 'absent'],
  ]);
});

test('plain text outside observed upstream behaviour leaves body.links unavailable', async () => {
  const input = await project('From: a@example.org\r\nContent-Type: text/plain\r\n\r\nVisit bücher.de today\r\n');
  assert.deepEqual(input.fields['body.links'], { state: 'unavailable', reason: 'body_extraction_incomplete' });
});

test('ordinary HTML strings use a 256 KiB UTF-8 boundary without truncation', async () => {
  for (const html of ['b'.repeat(256 * 1024), 'é'.repeat(128 * 1024)]) {
    const exact = await project('Content-Type: text/html; charset=utf-8\r\n\r\n' + html);
    assert.deepEqual(exact.fields['body.html.raw'], { state: 'present', value: html, evidence_ids: ['message/p0'] });
    const over = await project('Content-Type: text/html; charset=utf-8\r\n\r\n' + html + 'b');
    assert.deepEqual(over.fields['body.html.raw'], { state: 'unavailable', reason: 'engine_string_limit' });
  }
});

test('decoded query keys and values retain the independent 16 KiB boundary', async () => {
  for (const size of [16 * 1024, 16 * 1024 + 1]) {
    for (const query of ['k=' + 'v'.repeat(size), 'k'.repeat(size) + '=v']) {
      const input = await project(`Content-Type: text/plain\r\n\r\nhttps://example.com/?${query}`);
      const links = input.fields['body.links'];
      if (links.state !== 'present') assert.fail('Expected extracted link');
      const decoded = links.value[0].fields['href_url.query_params_decoded'];
      if (size === 16 * 1024) assert.equal(decoded.state, 'present');
      else assert.deepEqual(decoded, { state: 'unavailable', reason: 'engine_query_limit' });
    }
  }
});

test('HTML links reproduce every synthetic upstream fixture within the verified fields', async t => {
  const nullableString = v.nullable(v.string());
  const reference = v.parse(v.object({ cases: v.array(v.strictObject({ name: v.string(), eml: v.string(), links: v.array(v.strictObject({
    url: v.string(), domain: nullableString, root_domain: nullableString, path: nullableString, query_params: nullableString,
    query_params_decoded: v.nullable(v.record(v.string(), v.array(v.string()))), fragment: nullableString, display_text: nullableString,
  })) })) }), JSON.parse(await readFile(new URL('../../../mql/testdata/fields/html-links-reference.json', import.meta.url), 'utf8')));
  const unavailableCases = new Set(['long-5000', 'long-10000', 'long-query-10000', 'area-href', 'svg-a-href', 'svg-a-xlink', 'href-and-xlink']);
  const unverifiedFields = new Set(['href_url.domain.domain', 'href_url.domain.root_domain', 'href_url.path',
    'href_url.query_params', 'href_url.query_params_decoded', 'href_url.fragment']);
  const unavailable = new Map(['html_link_fields_unverified', 'root_domain_unverified', 'display_text_url_form_unverified']
    .map(reason => [reason, { count: 0, cases: new Set<string>() }]));
  type LinkFields = Extract<MqlEvidence['fields']['body.links'], { state: 'present' }>['value'][number]['fields'];
  assert.equal(reference.cases.length, 64);

  for (const fixture of reference.cases) {
    const input = await project(fixture.eml);
    const links = input.fields['body.links'];

    if (unavailableCases.has(fixture.name)) {
      assert.deepEqual(links, { state: 'unavailable', reason: 'body_extraction_incomplete' }, fixture.name);
      continue;
    }

    if (links.state !== 'present') assert.fail(`${fixture.name}: expected listed links`);
    assert.equal(links.value.length, fixture.links.length, fixture.name);

    for (const [index, expected] of fixture.links.entries()) {
      const fields: LinkFields = links.value[index].fields;
      const parsed = URL.parse(expected.url);
      const web = /^https?:\/\//i.test(expected.url) && (parsed?.protocol === 'http:' || parsed?.protocol === 'https:');
      const unverified = expected.url !== '' && !web && !/^(?:mailto|javascript|data|callto|tel|sms):/i.test(expected.url);
      const pairs: [keyof LinkFields, unknown][] = [['href_url.url', expected.url], ['href_url.domain.domain', expected.domain],
        ['href_url.domain.root_domain', expected.root_domain], ['href_url.path', expected.path], ['href_url.query_params', expected.query_params],
        ['href_url.query_params_decoded', expected.query_params_decoded], ['href_url.fragment', expected.fragment], ['display_text', expected.display_text]];

      for (const [path, value] of pairs) {
        const field = fields[path];
        const label = `${fixture.name}: ${index} ${path}`;

        if (field.state === 'unavailable') {
          const allowed = (field.reason === 'html_link_fields_unverified' && unverified && unverifiedFields.has(path))
            || (field.reason === 'root_domain_unverified' && path === 'href_url.domain.root_domain')
            || (field.reason === 'display_text_url_form_unverified' && path === 'display_text');
          assert.ok(allowed, `${label}: ${field.reason}`);
          const counts = unavailable.get(field.reason);
          if (!counts) assert.fail('Unexpected unavailable reason');
          counts.count++;
          counts.cases.add(fixture.name);
          continue;
        }

        if (path === 'href_url.query_params_decoded') {
          const query = fields['href_url.query_params_decoded'];
          if (query.state === 'present') assert.deepEqual(Object.fromEntries(query.value.map(({ key, values }) => [key, values])), value ?? {}, label);
          else assert.equal(value, null, label);
        } else assert.deepEqual(field.state === 'present' ? field.value : null, value, label);
      }
    }
  }

  for (const [reason, counts] of unavailable) t.diagnostic(JSON.stringify({ reason, count: counts.count, cases: [...counts.cases].sort() }));
});

test('HTML outside observed upstream behaviour leaves body.links unavailable', async () => {
  for (const html of ['<span href="https://x.example.com/">x</span>', '<a href="\thttps://x.example.com/">x</a>', '<a href=" #x">x</a>',
    '<area href="https://x.example.com/">', '<svg><a href="https://x.example.com/"><text>x</text></a></svg>']) {
    const input = await project('Content-Type: text/html\r\n\r\n' + html);
    assert.deepEqual(input.fields['body.links'], { state: 'unavailable', reason: 'body_extraction_incomplete' });
  }
});

test('the 512-link limit applies to combined HTML and plain parts without truncation', async () => {
  for (const total of [512, 513]) {
    const plain = Array.from({ length: total - 400 }, (_, index) => `https://plain.example.com/${index}`).join('\r\n');
    const html = '<a href="https://html.example.com/">x</a>'.repeat(200);
    const input = await project('Content-Type: multipart/mixed; boundary=b\r\n\r\n'
      + '--b\r\nContent-Type: text/plain\r\n\r\n' + plain + '\r\n'
      + '--b\r\nContent-Type: text/html\r\n\r\n' + html + '\r\n'
      + '--b\r\nContent-Type: text/html\r\n\r\n' + html + '\r\n--b--\r\n');
    const links = input.fields['body.links'];

    if (total === 513) {
      assert.deepEqual(links, { state: 'unavailable', reason: 'body_extraction_incomplete' });
      continue;
    }

    if (links.state !== 'present') assert.fail('Expected exactly 512 links');
    assert.equal(links.value.length, total);
    assert.equal(links.value[0].evidence_id, 'message/p2/html0');
    assert.equal(links.value[200].evidence_id, 'message/p3/html0');
    assert.equal(links.value[400].evidence_id, 'message/p1/text0');
  }
});
