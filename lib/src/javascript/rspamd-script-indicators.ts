/*
 * Copyright 2026 Vsevolod Stakhov
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *    http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Finds Rspamd's fixed script indicators without parsing or executing JavaScript.
 * Modified for Angry Carp: translated to TypeScript with fresh per-call results.
 * This ports contains_word and the keyword loop, not Rspamd's SVG parser or scoring.
 * https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L248-L289
 * https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L697-L703
 *
 * ASCII folding preserves the upstream match boundaries. Unicode lowercasing
 * would change a non-ASCII boundary, for example the Kelvin sign becoming k.
 * These hints can occur in comments and strings. They are not proof of obfuscation.
 */
const scriptKeywords = ['atob', 'Blob', 'createObjectURL', 'msSaveOrOpenBlob', 'document.write',
  'eval', 'fromCharCode', 'unescape', 'location', 'innerHTML', 'XMLHttpRequest', 'fetch', 'setTimeout'];

/** Accepts caller-bounded script text. Returns unique fixed labels in upstream keyword order. */
export function scanScript(code: string): string[] {
  const folded = code.replace(/[A-Z]/g, (character) => character.toLowerCase());

  return scriptKeywords.filter((keyword) => containsWord(folded, keyword.toLowerCase()));
}

function containsWord(haystack: string, needle: string): boolean {
  let offset = 0;

  while (offset + needle.length <= haystack.length) {
    const start = haystack.indexOf(needle, offset);
    if (start === -1) return false;
    const end = start + needle.length;
    const leftOk = start === 0 || !/[a-z0-9_$]/.test(haystack[start - 1]);
    const rightOk = end >= haystack.length || !/[a-z0-9_$]/.test(haystack[end]);
    if (leftOk && rightOk) return true;
    offset = start + 1;
  }

  return false;
}
