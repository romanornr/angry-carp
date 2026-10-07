import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractEmailLinks } from '../email-links/extract-links.ts';
import { findHtmlLinks } from './sublime-html-links.ts';

test('HTML links apply the ordered skip, whitespace and scheme steps', () => {
  for (const href of ['', 'tel:+1', 'sms:+1', '#top', '#']) {
    assert.deepEqual(findHtmlLinks(extractEmailLinks(`<a href="${href}">x</a>`)), { links: [], uncertain: false });
  }

  for (const href of ['\thttps://example.com/', 'https://example.com/\n', ' #top', ' \thttps://example.com/ ']) {
    assert.equal(findHtmlLinks(extractEmailLinks(`<a href="${href}">x</a>`)).uncertain, true);
  }

  const cases = [
    { href: '   ', url: '', kind: 'opaque' },
    { href: '  https://EXAMPLE.com/p?x=1#f  ', url: 'https://EXAMPLE.com/p?x=1#f', kind: 'web' },
    { href: 'HTTP://example.com/', url: 'HTTP://example.com/', kind: 'web' },
    { href: 'mailto:a@example.com', url: 'mailto:a@example.com', kind: 'mailto' },
    { href: 'MAILTO:a@example.com?subject=x#f', url: 'MAILTO:a@example.com?subject=x#f', kind: 'mailto' },
    ...['javascript:go()?x=1#y', 'data:text/plain,x?y#z', 'callto:+1', 'TEL:+1', 'Tel:+1', 'SMS:+1'].map(href => ({ href, url: href, kind: 'opaque' })),
    { href: ' tel:+1', url: 'tel:+1', kind: 'opaque' },
    ...['ftp://example.com/x', '/relative', 'relative.html', '//example.com/x', 'https://['].map(href => ({ href, url: href, kind: 'unverified' })),
  ];

  for (const item of cases) {
    const result = findHtmlLinks(extractEmailLinks(`<a href="${item.href}">A <b>B</b></a>`));
    assert.deepEqual(result, { uncertain: false, links: [{ occurrenceId: 0, url: item.url, kind: item.kind, anchorText: { text: 'A B', truncated: false } }] });
  }
});

test('HTML links retain occurrence IDs, order and anchor text truncation', () => {
  const result = findHtmlLinks(extractEmailLinks('<img src="/image"><a href="https://example.com/">' + 'x'.repeat(257)
    + '</a><a href="tel:+1">skip</a><a href="mailto:a@example.com">mail</a>'));
  assert.equal(result.uncertain, false);
  assert.deepEqual(result.links.map(link => link.occurrenceId), [1, 3]);
  assert.deepEqual(result.links[0].anchorText, { text: 'x'.repeat(256), truncated: true });
});

test('bounded extraction and unobserved HTML leave the list uncertain', () => {
  const cases = [
    '<b></b>'.repeat(20_001),
    '<a href="https://example.com/">x</a>'.repeat(201),
    '<template><a href="https://example.com/">x</a></template>',
    '<math><mi>x</mi></math>',
    '<svg><a href="https://example.com/"></a></svg>',
    '<svg><a xlink:href="https://example.com/"></a></svg>',
    '<svg>' + '<g></g>'.repeat(20_000) + '</svg>',
    '<span href="https://example.com/">x</span>',
    '<area href="https://example.com/">',
  ];

  for (const html of cases) assert.equal(findHtmlLinks(extractEmailLinks(html)).uncertain, true);
});

test('long anchor references are uncertain but long image references do not suppress links', () => {
  for (const href of ['https://example.com/' + 'a'.repeat(4097), '//example.com/' + 'a'.repeat(4097), 'data:text/plain,' + 'a'.repeat(4097)]) {
    const result = findHtmlLinks(extractEmailLinks(`<a href="${href}">x</a>`));
    assert.equal(result.uncertain, true);
    assert.deepEqual(result.links, []);
  }

  const result = findHtmlLinks(extractEmailLinks('<img src="data:text/plain,' + 'a'.repeat(4097) + '"><a href="https://example.com/">x</a>'));
  assert.equal(result.uncertain, false);
  assert.deepEqual(result.links.map(link => link.url), ['https://example.com/']);
});

test('observed ignored URL attributes and SVG without links do not suppress anchors', () => {
  const html = '<head><base href="/base"><link href="/style"><meta http-equiv="refresh" content="0;url=/next"></head>'
    + '<body background="/body"><table background="/table"><tr><td background="/cell">x</td></tr></table>'
    + '<video poster="/poster"><source src="/video"></video><form action="/post"><button formaction="/button">x</button></form>'
    + '<iframe src="/frame"></iframe><div href="/div"></div><embed src="/embed"><script src="/script"></script>'
    + '<input src="/input"><object data="/object"></object><audio src="/audio"></audio><svg><image href="/image"/></svg>'
    + '<a href="https://example.com/">x</a></body>';
  const result = findHtmlLinks(extractEmailLinks(html));
  assert.equal(result.uncertain, false);
  assert.equal(result.links.length, 1);
  const frame = extractEmailLinks('<frameset><frame src="/frame"></frameset>');
  assert.deepEqual(frame.coverage.urlAttributes, { 'frame[src]': 1 });
  assert.deepEqual(findHtmlLinks(frame), { links: [], uncertain: false });
});
