/**
 * Counts Unicode's default-ignorable characters, such as zero-width spaces, in decoded text.
 * Phishers can use them to pad subjects or split words so filters and readers miss them.
 * Count them before any text processing removes them.
 * The counts help identify text that needs review.
 */

/**
 * Takes decoded text whose size the caller has already limited.
 * Returns how many hidden characters it contains and which ones, the longest unbroken run,
 * how often they split a word (and how many of those splits were soft hyphens only),
 * and up to 16 example positions as string indexes. The text itself is never stored.
 */
export function inspectDefaultIgnorables(text: string) {
  let codePoints = 0;
  let count = 0;
  let longestRun = 0;
  let run = 0;
  let asciiWordInterruptions = 0;
  let softHyphenWordInterruptions = 0;
  let onlySoftHyphens = true;
  let previousAsciiLetter = false;
  let utf16Index = 0;
  const characters = new Map<string, number>();
  const examples: { utf16Index: number; codePoint: string }[] = [];

  for (const character of text) {
    codePoints++;

    // Property membership follows the runtime's Unicode data, so its version is returned with the counts.
    // Unicode property definition and ranges:
    // https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/data/unidata/DerivedCoreProperties.txt#L10923-L10971
    if (/\p{Default_Ignorable_Code_Point}/u.test(character)) {
      count++;
      run++;
      onlySoftHyphens &&= character === '\u00ad';
      longestRun = Math.max(longestRun, run);
      const codePoint = `U+${character.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0')}`;
      characters.set(codePoint, (characters.get(codePoint) ?? 0) + 1);

      // Only stored examples stop at the cap, so counts still cover long runs.
      // VS Code stops scanning at its cap, which would undercount stuffing here.
      // https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/editor/common/services/unicodeTextModelHighlighter.ts#L69-L102
      if (examples.length < 16) examples.push({ utf16Index, codePoint });
    } else {
      const asciiLetter = /^[A-Za-z]$/.test(character);

      if (run && previousAsciiLetter && asciiLetter) {
        asciiWordInterruptions++;
        if (onlySoftHyphens) softHyphenWordInterruptions++;
      }
      previousAsciiLetter = asciiLetter;
      run = 0;
      onlySoftHyphens = true;
    }
    utf16Index += character.length;
  }

  return { unicodeVersion: process.versions.unicode, codePoints, count, longestRun, asciiWordInterruptions, softHyphenWordInterruptions,
    characters: [...characters].map(([codePoint, count]) => ({ codePoint, count })), examples, examplesOmitted: count - examples.length };
}
