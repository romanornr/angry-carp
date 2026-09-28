import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectHidingDeclarations } from './inspect-hiding-declarations.ts';

test('CSS syntax handles comments, escaped identifiers, case, duplicates, and numeric opacity', () => {
  const input = String.raw`DISPLAY:/**/none !important; display:block; visib\69lity:h\69 dden; opacity:-0.0; opacity:0%;`;
  const expected = { kind: 'inspected', declarations: ['display:none', 'visibility:hidden', 'opacity:0'], parseErrors: 0 };
  assert.deepEqual(inspectHidingDeclarations(input), expected);
  assert.deepEqual(inspectHidingDeclarations(input), expected);
  assert.deepEqual(inspectHidingDeclarations('display:block; opacity:1; visibility:visible; content:"display:none"'),
    { kind: 'inspected', declarations: [], parseErrors: 0 });
});

test('CSS recovery and input limits are explicit, while computed values remain unresolved', () => {
  assert.deepEqual(inspectHidingDeclarations('broken; display:none'),
    { kind: 'inspected', declarations: ['display:none'], parseErrors: 1 });
  assert.deepEqual(inspectHidingDeclarations(' '.repeat(16_385)), { kind: 'unavailable', reason: 'css_input_limit' });
  assert.deepEqual(inspectHidingDeclarations('display:var(--mode); opacity:calc(0);'),
    { kind: 'inspected', declarations: [], parseErrors: 0 });
});
