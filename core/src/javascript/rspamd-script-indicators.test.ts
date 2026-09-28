import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanScript } from './rspamd-script-indicators.ts';

test('Rspamd keyword order, ASCII boundaries, case folding, and deduplication survive translation', () => {
  const code = 'EVAL(atob(x)); eval(x); document.write(x); new Blob(x); String.fromCharCode(65);';
  const expected = ['atob', 'Blob', 'document.write', 'eval', 'fromCharCode'];
  assert.deepEqual(scanScript(code), expected);
  assert.deepEqual(scanScript(code), expected);
  assert.deepEqual(scanScript('myeval eval1 $eval _eval eval_ documentXwrite'), []);
  assert.deepEqual(scanScript('éeval(x); eval🙂;'), ['eval']);
  assert.deepEqual(scanScript('evalK'), ['eval']);
  assert.deepEqual(scanScript('ｆetch(x)'), []);
});

test('matching records hints in comments but does not deobfuscate computed spellings', () => {
  assert.deepEqual(scanScript('/* eval is mentioned here */ "atob"'), ['atob', 'eval']);
  assert.deepEqual(scanScript('globalThis["ev"+"al"](x)'), []);
  assert.deepEqual(scanScript('plain prose about JavaScript'), []);
});
