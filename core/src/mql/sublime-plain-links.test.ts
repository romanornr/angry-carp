import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as v from 'valibot';
import { findPlainTextLinks } from './sublime-plain-links.ts';

const reference = v.parse(v.object({
  cases: v.array(v.strictObject({ text: v.string(), links: v.array(v.string()) })),
  endings: v.object({ accepted: v.array(v.string()), rejected: v.array(v.string()) }),
}), JSON.parse(await readFile(new URL('../../../mql/testdata/fields/plain-links-reference.json', import.meta.url), 'utf8')));

test('reproduces every observed upstream plain-text link, in upstream order', () => {
  for (const { text, links } of reference.cases) {
    const found = findPlainTextLinks(text);
    assert.deepEqual(found.links.map(link => link.text), links, JSON.stringify(text));
    assert.equal(found.uncertain, false, JSON.stringify(text));
  }
});

test('accepts exactly the upstream endings on links without a scheme', () => {
  for (const ending of reference.endings.accepted) assert.deepEqual(findPlainTextLinks(`probe.${ending}`).links.map(link => link.text), [`probe.${ending}`], ending);

  for (const ending of reference.endings.rejected) assert.deepEqual(findPlainTextLinks(`probe.${ending}`).links, [], ending);
});

test('marks unobserved shapes uncertain instead of guessing', () => {
  for (const text of ['Visit bücher.de today', 'See (https://a.example.com/a]) done', 'first.last\u00a0f@x.example.com', 'a-b\u00a0l@x.example.com', 'See https://a.example.com/p% done']) {
    assert.equal(findPlainTextLinks(text).uncertain, true, text);
  }
});

test('reports email links with their domain', () => {
  assert.deepEqual(findPlainTextLinks('Contact First.Last@Mail.Example.com please').links, [{ kind: 'mailto', text: 'First.Last@Mail.Example.com', index: 8, domain: 'mail.example.com' }]);
});
