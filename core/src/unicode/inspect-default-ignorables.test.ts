import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectDefaultIgnorables } from './inspect-default-ignorables.ts';

test('distinguishes soft-hyphen-only interruptions without losing mixed or dense runs', () => {
  assert.partialDeepStrictEqual(inspectDefaultIgnorables('hy\u00adphen'),
    { count: 1, asciiWordInterruptions: 1, softHyphenWordInterruptions: 1 });
  assert.partialDeepStrictEqual(inspectDefaultIgnorables('a\u00ad\u034fb'),
    { count: 2, asciiWordInterruptions: 1, softHyphenWordInterruptions: 0 });
  assert.partialDeepStrictEqual(inspectDefaultIgnorables('a' + '\u00ad'.repeat(100) + 'b'),
    { count: 100, longestRun: 100, asciiWordInterruptions: 1, softHyphenWordInterruptions: 1 });
});

test('counts all characters after the evidence cap and keeps original UTF-16 offsets', () => {
  const result = inspectDefaultIgnorables('😀a\u034fb ' + '\u180e'.repeat(2000));
  assert.partialDeepStrictEqual(result, { codePoints: 2005, count: 2001, longestRun: 2000,
    asciiWordInterruptions: 1, examplesOmitted: 1985,
    characters: [{ codePoint: 'U+034F', count: 1 }, { codePoint: 'U+180E', count: 2000 }] });
  assert.deepEqual(result.examples.slice(0, 2), [{ utf16Index: 3, codePoint: 'U+034F' }, { utf16Index: 6, codePoint: 'U+180E' }]);
  assert.equal(result.examples.length, 16);
  assert.partialDeepStrictEqual(inspectDefaultIgnorables('一\u{E0100}二'), { codePoints: 3, count: 1, longestRun: 1,
    asciiWordInterruptions: 0, examples: [{ utf16Index: 1, codePoint: 'U+E0100' }] });
});

test('retains legitimate Unicode as observations and carries no state between invocations', () => {
  const first = inspectDefaultIgnorables('می\u200cروم 👩\u200d💻');
  assert.partialDeepStrictEqual(first, { count: 2, longestRun: 1, asciiWordInterruptions: 0, examplesOmitted: 0 });
  assert.deepEqual(inspectDefaultIgnorables('').characters, []);
  const again = inspectDefaultIgnorables('می\u200cروم 👩\u200d💻');
  assert.deepEqual(again, first);
  assert.partialDeepStrictEqual(inspectDefaultIgnorables('a\u034fb'), { count: 1, asciiWordInterruptions: 1 });
});
