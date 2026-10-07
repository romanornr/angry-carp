import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { extractEmailLinks, summarizeEmailLinks, MAX_HTML_BYTES } from './extract-links.ts';

test('retains separate image and action roles, repeated occurrences and enclosing links', () => {
  const result = extractEmailLinks('<a href="https://download.example/setup">Get <b>app</b>' +
    '<img src="https://brand.example/logo.png" alt="Brand"></a>' +
    '<img src="https://brand.example/logo.png">');
  assert.deepEqual(result.occurrences.map((item) => ({
    id: item.id, kind: item.kind, reference: item.reference,
    ...('enclosingAnchorId' in item && { enclosingAnchorId: item.enclosingAnchorId }),
    ...('text' in item && { text: item.text }),
  })), [
    { id: 0, kind: 'anchor', reference: { kind: 'web', value: 'https://download.example/setup',
      url: 'https://download.example/setup', hostname: 'download.example' }, text: 'Get app' },
    { id: 1, kind: 'image', reference: { kind: 'web', value: 'https://brand.example/logo.png',
      url: 'https://brand.example/logo.png', hostname: 'brand.example' }, enclosingAnchorId: 0 },
    { id: 2, kind: 'image', reference: { kind: 'web', value: 'https://brand.example/logo.png',
      url: 'https://brand.example/logo.png', hostname: 'brand.example' }, enclosingAnchorId: null },
  ]);
  assert.equal(result.embeddedResourceResolution, 'unavailable');
});

test('retains marked quote occurrences without marking siblings or similarly named classes', () => {
  const result = extractEmailLinks('<blockquote><img src="https://quoted.example/a"></blockquote>' +
    '<div class="history\tgmail_quote"><a href="https://quoted.example/b"><img src="https://quoted.example/c"></a></div>' +
    '<div class="not_gmail_quote"><a href="https://current.example/d">Current</a></div>' +
    '<a href="https://current.example/e">After quote</a>');
  assert.deepEqual(result.occurrences.map(({ quoteContext }) => quoteContext),
    ['marked_quote', 'marked_quote', 'marked_quote', 'unmarked', 'unmarked']);
});

test('decodes HTML entities but keeps UTF-16 spans into the supplied source', () => {
  const html = '💡<a href="https://example.test/?a=1&amp;b=2">A &amp; B</a>';
  const [anchor] = extractEmailLinks(html).occurrences;
  assert.equal(anchor.kind, 'anchor');
  assert.deepEqual(anchor.reference, { kind: 'web', value: 'https://example.test/?a=1&b=2',
    url: 'https://example.test/?a=1&b=2', hostname: 'example.test' });
  assert.ok(anchor.attributeSpan);
  assert.equal(html.slice(anchor.attributeSpan.start, anchor.attributeSpan.end),
    'href="https://example.test/?a=1&amp;b=2"');
  if (anchor.kind === 'anchor') assert.equal(anchor.text, 'A & B');
});

test('recovers nested anchors and preserves non-web references without guessing a base or MIME part', () => {
  const result = extractEmailLinks('<base href="https://base.example/">' +
    '<a href="/relative"><a href="cid:part"><img src="data:image/png;base64,AA=="></a>' +
    '<img src="https://192.0.2.1/logo"><img src="https://[2001:db8::1]/logo">' +
    '<a href="https://["></a><a href="mailto:a@example.test"></a><img src="">');
  assert.deepEqual(result.occurrences.map((item) => item.reference.kind),
    ['relative', 'cid', 'data', 'web', 'web', 'invalid', 'other', 'empty']);
  const image = result.occurrences[2];
  assert.ok(image.kind === 'image');
  assert.equal(image.enclosingAnchorId, 1);
  assert.equal(result.coverage.unsupported.base, 1);
});

test('records skipped constructs and observed unsupported attributes, without parsing their contents', () => {
  const result = extractEmailLinks('<style>body{background:url(https://hidden.example)}</style>' +
    '<script>"<img src=x>"</script><template><img src=x></template>' +
    '<svg><image href="x"/></svg><!-- <img src=x> -->' +
    '<form action="/post"><img srcset="/a 1x" style="color:red"><button formaction="/other">Go</button></form>');
  assert.deepEqual(result.occurrences, []);
  assert.deepEqual(result.coverage.unsupported, { base: 0, srcset: 1, style: 2, svg: 1,
    form: 1, script: 1, template: 1, comment: 1, foreign: 0, otherUrlAttribute: 1 });
});

test('retains hosts from padded and scheme-relative URLs without inventing a final destination', () => {
  const result = extractEmailLinks('<a href="https://action.example/login?' + 'a'.repeat(4100) + '"></a>' +
    '<img src="//cdn.example/logo"><a href="/local"></a>' +
    '<img src="https://' + 'a'.repeat(4100) + '.example/image">');
  assert.deepEqual(result.occurrences.map((item) => item.reference), [
    { kind: 'web', value: null, url: null, hostname: 'action.example' },
    { kind: 'scheme_relative', value: '//cdn.example/logo', hostname: 'cdn.example' },
    { kind: 'relative', value: '/local' },
    { kind: 'web', value: null, url: null, hostname: null },
  ]);
  assert.deepEqual(result.coverage.limits, ['reference_limit']);
});

test('rejects oversized HTML and marks bounded traversal and output as partial', () => {
  assert.throws(() => extractEmailLinks('é'.repeat(MAX_HTML_BYTES / 2 + 1)));
  assert.equal(extractEmailLinks('x'.repeat(MAX_HTML_BYTES)).occurrences.length, 0);
  const many = extractEmailLinks('<img src="/x">'.repeat(201));
  assert.equal(many.occurrences.length, 200);
  assert.deepEqual(many.coverage.limits, ['occurrence_limit']);
  assert.deepEqual(extractEmailLinks('<b></b>'.repeat(20_001)).coverage.limits, ['node_limit']);
  const bounded = extractEmailLinks('<a href="' + 'x'.repeat(4097) + '">' +
    'a'.repeat(255) + '💡</a>');
  assert.deepEqual(bounded.occurrences[0].reference, { kind: 'omitted', reason: 'reference_limit' });
  const anchor = bounded.occurrences[0];
  assert.ok(anchor.kind === 'anchor');
  assert.equal(anchor.text, 'a'.repeat(255));
  assert.equal(anchor.textTruncated, true);
  assert.deepEqual(bounded.coverage.limits, ['reference_limit', 'text_limit']);
});

test('model summary contains only selected hosts, roles, relationships and coverage', () => {
  const result = extractEmailLinks('<a href="https://private-user:private-password@action.example/private-path?private-query#private-fragment">' +
    'private-text<img src="https://image.example/private-image" alt="private-alt"></a>' +
    '<a href="cid:private-part"><img src="/private-relative"></a>' +
    '<a href="https://padded.example/private-path?' + 'a'.repeat(4100) + '"></a>' +
    '<img src="//cdn.example/private-image">');
  const summary = summarizeEmailLinks(result);
  assert.deepEqual(summary.occurrences, [
    { id: 0, role: 'anchor', referenceKind: 'web', hostname: 'action.example', enclosingAnchorId: null },
    { id: 1, role: 'image', referenceKind: 'web', hostname: 'image.example', enclosingAnchorId: 0 },
    { id: 2, role: 'anchor', referenceKind: 'cid', hostname: null, enclosingAnchorId: null },
    { id: 3, role: 'image', referenceKind: 'relative', hostname: null, enclosingAnchorId: 2 },
    { id: 4, role: 'anchor', referenceKind: 'web', hostname: 'padded.example', enclosingAnchorId: null },
    { id: 5, role: 'image', referenceKind: 'scheme_relative', hostname: 'cdn.example', enclosingAnchorId: null },
  ]);
  assert.doesNotMatch(JSON.stringify(summary), /private-|[/?#@]/);
});

test('body text joins inline nodes, decodes once, and separates blocks and quote contexts', () => {
  const html = '<title>excluded</title><p>Goo<span>&#x34f;</span>gle &amp;#x34f;</p>'
    + '<div>A</div><div>&#x34f;B</div><blockquote>quoted<span> text</span></blockquote><p>tail</p>';
  const result = extractEmailLinks(html);
  const expected = [
    { quoteContext: 'unmarked', text: 'Goo\u034fgle &#x34f;' },
    { quoteContext: 'unmarked', text: 'A' },
    { quoteContext: 'unmarked', text: '\u034fB' },
    { quoteContext: 'marked_quote', text: 'quoted text' },
    { quoteContext: 'unmarked', text: 'tail' },
  ];
  assert.deepEqual(result.bodyText, expected);
  assert.deepEqual(extractEmailLinks(html).bodyText, expected);
  assert.doesNotMatch(JSON.stringify(summarizeEmailLinks(result)), /quoted text|Goo|tail/);
});

test('body text preserves CSS-hidden evidence and excludes unexamined executable subtrees', () => {
  const result = extractEmailLinks('<div style="display:none">hidden\u034ftext</div>'
    + '<p>before<script>privateScript</script>after<style>privateStyle</style>end</p>'
    + '<template>privateTemplate</template><svg><text>privateSvg</text></svg>');
  assert.deepEqual(result.bodyText.map(({ text }) => text), ['hidden\u034ftext', 'before', 'after', 'end']);
  assert.equal(result.coverage.unsupported.script, 1);
  assert.equal(result.coverage.unsupported.style, 2);
});

test('body text reports partial traversal when link retention stops the walk', () => {
  const result = extractEmailLinks('<p>examined</p>' + '<a href="https://example.com">x</a>'.repeat(201) + '<p>unexamined</p>');
  assert.deepEqual(result.coverage.limits, ['occurrence_limit']);
  assert.equal(result.bodyText[0].text, 'examined');
  assert.equal(result.bodyText.map(({ text }) => text).join('').includes('unexamined'), false);
});

test('script collection distinguishes constructs from prose and data without retaining payloads', () => {
  const html = '<p>javascript eval atob</p><script type="application/ld+json">{"eval":"private-json"}</script>'
    + '<script>eval(atob("private-payload"))</script><script type="module" src="https://example.com/private-script"></script>'
    + '<img onerror="String.fromCharCode(65)"><a href="java&#x09;script:eval(1)">click</a>'
    + '<blockquote><script>fetch("private-url")</script></blockquote>';
  const result = extractEmailLinks(html);
  assert.deepEqual(result.scripts.map(({ quoteContext, construct }) => ({ quoteContext, construct })), [
    { quoteContext: 'unmarked', construct: { kind: 'script_element', indicators: ['atob', 'eval'] } },
    { quoteContext: 'unmarked', construct: { kind: 'external_script', indicators: [] } },
    { quoteContext: 'unmarked', construct: { kind: 'event_handler_candidate', indicators: ['fromCharCode'] } },
    { quoteContext: 'unmarked', construct: { kind: 'javascript_url', indicators: ['eval'] } },
    { quoteContext: 'marked_quote', construct: { kind: 'script_element', indicators: ['fetch'] } },
  ]);
  assert.doesNotMatch(JSON.stringify(result.scripts), /private-/);
  assert.doesNotMatch(JSON.stringify(summarizeEmailLinks(result)), /private-/);
});

test('script and CSS result limits report partial coverage and CSS never suppresses text', () => {
  const result = extractEmailLinks('<div style="display:&#110;one">hidden evidence</div>'
    + '<script>eval(1)</script>'.repeat(201));
  assert.deepEqual(result.bodyText, [{ quoteContext: 'unmarked', text: 'hidden evidence' }]);
  assert.deepEqual(result.styles[0].result, { kind: 'inspected', declarations: ['display:none'], parseErrors: 0 });
  assert.equal(result.scripts.length, 200);
  assert.ok(result.coverage.limits.includes('script_limit'));
  const styles = extractEmailLinks('<div style="opacity:0">text</div>'.repeat(201));
  assert.equal(styles.styles.length, 200);
  assert.ok(styles.coverage.limits.includes('style_limit'));
});

test('additive URL coverage preserves existing extraction and summary output', () => {
  const attributes = '<meta http-equiv="ReFrEsH" content="0;url=/next"><div href="/h" src="/s" background="/b" poster="/p" formaction="/f" action="/a" data="/d"></div>'
    + '<a href="https://example.com/">x</a><img src="https://example.com/i"><template src="/t"><div href="/skipped"></div></template>'
    + '<script src="/script">ignored</script><svg href="/svg"><image href="/skipped"/></svg>';
  const attributeCounts = { 'meta[http-equiv=refresh]': 1, 'div[href]': 1, 'div[src]': 1, 'div[background]': 1,
    'div[poster]': 1, 'div[formaction]': 1, 'div[action]': 1, 'div[data]': 1, 'template[src]': 1, 'script[src]': 1, 'svg[href]': 1 };
  const svgCases = [
    { html: '<svg><a href="https://example.com/"><text>x</text></a></svg>', count: 1 },
    { html: '<svg><a xlink:href="https://example.com/"><text>x</text></a></svg>', count: 1 },
    { html: '<svg><a href="https://example.com/" xlink:href="https://other.example.com/"><text>x</text></a></svg>', count: 1 },
    { html: '<svg><image href="https://example.com/"></image><a><text>x</text></a></svg>', count: 0 },
    { html: '<svg>' + '<g></g>'.repeat(20_000) + '<a href="https://example.com/"></a></svg>', count: 1 },
    { html: '<svg><area href="/a"/><foreignObject><a xlink:href="/b">x</a></foreignObject></svg>', count: 2 },
  ];

  // Fingerprints pin all existing extractor fields and summary output at fd0ee19.
  // Removing only the two added properties must reproduce those bytes.
  const cases = [{ html: attributes, count: 0, attributes: attributeCounts, fingerprint: '555232664ab9e7a2b56d77768794922c56611e450e1a99cbf5704928c14c0e12' },
    { html: '<svg href="/a" xlink:href="/b"></svg>', count: 0, attributes: { 'svg[href]': 2 }, fingerprint: '5a95faaf8042992644fe47f8db96fc693999681eb00e08658e9a6d25cc16cf98' },
    ...svgCases.map(item => ({ ...item, attributes: {}, fingerprint: '5a95faaf8042992644fe47f8db96fc693999681eb00e08658e9a6d25cc16cf98' }))];

  for (const item of cases) {
    const result = extractEmailLinks(item.html);
    const { urlAttributes, svgLinks, ...coverage } = result.coverage;
    assert.deepEqual(urlAttributes, item.attributes);
    assert.equal(svgLinks, item.count);
    const previous = { ...result, coverage };
    assert.equal(createHash('sha256').update(JSON.stringify([previous, summarizeEmailLinks(result)])).digest('hex'), item.fingerprint);
  }
});

test('malformed HTML retains script constructs while escaped markup stays text', () => {
  const result = extractEmailLinks('<p>&lt;script&gt;eval(1)&lt;/script&gt;<img onerror=eval(1)><script>atob("x")');
  assert.deepEqual(result.scripts.map(({ construct }) => construct.kind), ['event_handler_candidate', 'script_element']);
  assert.deepEqual(result.bodyText, [{ quoteContext: 'unmarked', text: '<script>eval(1)</script>' }]);
});
