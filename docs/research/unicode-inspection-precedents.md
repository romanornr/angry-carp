# Unicode inspection precedents

Research checked on 2026-09-27. Scope is invisible characters in decoded message subjects and plain text. These implementations classify text. Neither supplies a validated email-phishing verdict or a stuffing threshold. All examples below are synthetic, with no private message identifiers.

## What can be reused

VS Code provides an existing TypeScript classifier and a character table containing both U+180E and U+034F. Its editor-specific scan and suppression rules need changes for email evidence. ICU provides a much narrower repeated-combining-mark algorithm under the misleadingly broad name `USPOOF_INVISIBLE`. Copying that algorithm alone would miss U+180E stuffing and a single U+034F inside a brand.

For the first email observation, use a versioned Unicode `Default_Ignorable_Code_Point` set and count occurrences before normalization. Preserve separate counts, code points, and bounded examples. This is a proposed local policy built on Unicode data, not an existing upstream phishing algorithm. VS Code's table is a viable alternative if the desired category is its broader editor definition of invisibility. Do not silently interchange the two definitions.

## VS Code has a directly inspectable TypeScript implementation

Source snapshot is Microsoft VS Code commit `949da6fcdcf06bfa017025df4200a17fbfcd86c7`. The relevant files are:

- [`unicodeTextModelHighlighter.ts`](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/editor/common/services/unicodeTextModelHighlighter.ts#L12-L103), the scanner and result aggregation.
- [`CodePointHighlighter`](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/editor/common/services/unicodeTextModelHighlighter.ts#L153-L238), candidate selection and contextual classification.
- [`InvisibleCharacters` in `strings.ts`](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/base/common/strings.ts#L1360-L1392), generated data and set membership.
- [`AmbiguousCharacters` in `strings.ts`](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/base/common/strings.ts#L1243-L1358), locale-specific confusable mappings.
- [`unicodeTextModelHighlighter.test.ts`](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/editor/test/common/services/unicodeTextModelHighlighter.test.ts#L12-L55), a nonbreaking-space regression test.

### Control flow and data structures

The scanner receives a line-oriented text-model interface, options, and an optional line range. A `CodePointHighlighter` builds a `Set<number>` of candidate code points, removes explicitly allowed code points, and converts the candidates to a regex character class. Alternatively, it scans every nonbasic ASCII character. A `Searcher` walks the lines. Each candidate passes through contextual classification before the scanner records its `Range` and increments one of three counts.

The result has separate ambiguous, invisible, and nonbasic ASCII counts, an array of ranges, and `hasMore`. The reason type is a discriminated union. This separation is useful for evidence because a confusable character and an invisible character have different meanings. [Scanner and result code](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/editor/common/services/unicodeTextModelHighlighter.ts#L12-L152).

`InvisibleCharacters` lazily parses checked-in JSON, flattens its common and locale-specific arrays, and constructs a single `Set<number>`. Its membership test is an exact table lookup. The invisible set does not vary with `allowedLocales`. In contrast, `AmbiguousCharacters` constructs `Map<number, number>` mappings from alternating source and ASCII-target entries, intersects locale-specific maps, adds common mappings, and caches the result. [Classification data structures](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/base/common/strings.ts#L1257-L1392).

### Limits that a direct copy would retain

The scanner increments its count, then stops when it would add a range beyond the 1,000-range limit. Consequently, `hasMore` describes an incomplete scan and its counts are not full-message totals. Email analysis must distinguish bounded stored examples from complete counts, or explicitly expose incomplete coverage. [Limit and ordering](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/editor/common/services/unicodeTextModelHighlighter.ts#L69-L102).

The regex has no Unicode flag and the scanner adjusts matched UTF-16 spans around surrogate pairs. This is editor offset machinery, not a reusable Unicode counting contract. A mail scanner can iterate code points while maintaining explicit UTF-16 source offsets. Tests need supplementary-plane characters and lone surrogates. Do not describe JavaScript `string.length` as a code-point count. [Surrogate handling](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/editor/common/services/unicodeTextModelHighlighter.ts#L43-L61).

The inspected scan function does not catch exceptions or return typed input errors. It relies on its internal model and options. It uses per-call counters, ranges, and scanner state. There are no locks in these inspected classes. Lazy tables and caches are module state in a JavaScript execution context, not a design requiring ICU-style cross-thread mutexes. A local adaptation should keep candidate evidence per call and avoid adding shared mutable scan state. [Classifier construction](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/editor/common/services/unicodeTextModelHighlighter.ts#L153-L187).

### False-positive controls and data provenance

VS Code allows individual code points and locales. It also suppresses a candidate when its word has no basic ASCII but contains a nonconfusable, non-invisible nonbasic character. That helps an editor avoid warnings in natural-language words, but may hide evidence in mail. Its invisible branch still contains an emoji-handling TODO. These are reasons to retain raw observations separately from any warning decision. [Context suppression and TODO](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/src/vs/editor/common/services/unicodeTextModelHighlighter.ts#L190-L236).

The table names `hediet/vscode-unicode-data` as its generator. At generator commit `f3d1aeb2cf538f5f44d89d2ae961df62e03ea0a1`, a browser canvas renders candidate characters using `30px serif` and records characters that leave the canvas pixels empty. Another step subtracts characters found in VS Code localization data and separates common and language-specific entries. This is a rendering-derived table, not a declared implementation of Unicode's `Default_Ignorable_Code_Point`. The consumed table does not declare a Unicode version. [Canvas generation](https://github.com/hediet/vscode-unicode-data/blob/f3d1aeb2cf538f5f44d89d2ae961df62e03ea0a1/invisible-character-generator/browser-index.js#L1-L78), [localization filtering](https://github.com/hediet/vscode-unicode-data/blob/f3d1aeb2cf538f5f44d89d2ae961df62e03ea0a1/index.ts#L297-L344).

The generator snapshot is useful to explain provenance. It was not established as the exact historical generator revision that produced the pinned VS Code table. Its repository tree has no top-level license file, so do not copy generator code on the assumption that VS Code's license covers that separate repository. The consumed code and data are in Microsoft's MIT-licensed repository. Any copy still needs provenance and notice review.

### Copy feasibility and naming

The table and membership classifier are already TypeScript, so there is no language translation to perform. Copying the small classifier is technically feasible. Copying the whole scanner brings editor-specific `Range`, `Searcher`, word segmentation, contextual suppressions, and truncation semantics that do not fit aggregate mail evidence.

If the implementation actually copies this classifier, a name such as `vscode-invisible-characters.ts` and an opening comment identifying `InvisibleCharacters`, the pinned source, and local changes would reflect its origin. Preserve Microsoft's copyright and MIT permission notice in distributed copies or substantial portions. A link alone does not satisfy that notice requirement. [VS Code license](https://github.com/microsoft/vscode/blob/949da6fcdcf06bfa017025df4200a17fbfcd86c7/LICENSE.txt).

## ICU's invisible check is narrower than its name suggests

Source snapshot is ICU commit `43799caf7b5abcd4865397108ba90b444102567e`. This is a development snapshot with version macros `79.1`, not a claim about a released version. The main implementation is [`icu4c/source/i18n/uspoof.cpp`](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/i18n/uspoof.cpp#L570-L664).

### Algorithm and state

`checkImpl` clears a result object and conditionally runs checks selected by a bitmask. The `USPOOF_INVISIBLE` branch normalizes the identifier to NFD. It walks code points using UTF-16 widths. It remembers the first nonspacing mark without allocating a populated set. On additional marks, it uses a `UnicodeSet` to detect a repeated identical mark within the same uninterrupted nonspacing-mark sequence. Encountering any other category resets that state. The first duplicate sets a result bit and ends this check. [Exact loop](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/i18n/uspoof.cpp#L616-L658).

This checks repeated combining marks. It does not count arbitrary default-ignorable characters. U+180E has category `Cf`, so repeated U+180E resets the state rather than triggering the duplicate-mark condition. U+034F has category `Mn`, so a single occurrence does not meet the repetition condition. Other enabled ICU checks may still reject such identifiers. [Unicode category data](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/data/unidata/UnicodeData.txt#L848), [U+180E category](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/data/unidata/UnicodeData.txt#L5530).

A synthetic executable test used the installed ICU 78.3 C library with only `USPOOF_INVISIBLE` enabled. It did not build or execute the pinned development revision:

| Input written with escapes | Result bitmask | Status |
| --- | --- | --- |
| `A\u180E\u180EB` | `0` | `U_ZERO_ERROR` |
| `Goo\u034Fgle` | `0` | `U_ZERO_ERROR` |
| `a\u0301\u0301` | `32` | `U_ZERO_ERROR` |
| `a\u034F\u034F` | `32` | `U_ZERO_ERROR` |

The upstream regression tests cover a single accent, separated repeated accents within a combining sequence, and a composed accent that becomes a duplicate after NFD. They also explicitly assert that the deprecated position output is zero. [ICU tests](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/test/intltest/itspoof.cpp#L320-L350).

### Errors, ownership, and locks

ICU propagates `UErrorCode` separately from the result bitmask. A zero result must not be treated as a clean check without examining status. The public wrapper validates the checker and optional result object. If no result object is supplied, it creates one on the stack. [Wrapper](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/i18n/uspoof.cpp#L666-L685).

Global recommended and inclusion sets and the NFD normalizer use `UInitOnce` and `umtx_initOnce`. Initialization frees partial allocations on errors, freezes sets, and registers cleanup. Those mechanisms protect shared C++ process state. The scan itself uses local state. The header permits concurrent const checker operations and says mutations are not thread-safe. [Initialization](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/i18n/uspoof.cpp#L38-L107), [thread-safety contract](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/i18n/unicode/uspoof.h#L411-L417).

A TypeScript translation of this specific duplicate-mark loop is possible using NFD normalization, code-point iteration, a general-category lookup, and `Set<number>`. Calling it a faithful port also requires matching Unicode-version behavior and tests. C allocation handling, checker handle validation, and global initialization locks are not transferable requirements for a pure TypeScript function. Its original position API cannot supply meaningful evidence offsets, and NFD may change offsets from the original input.

An actual port could be named `icu-repeated-nonspacing-marks.ts`, with an opening comment naming `USPOOF_INVISIBLE` and explaining its limited meaning. ICU's current root license permits copying and modification with its copyright and permission notice in copies or associated documentation. Retain the applicable Unicode-3.0 notice and check additional notices for every copied file. [ICU license](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/LICENSE).

## Character-set choice for the first mail observation

Use `Default_Ignorable_Code_Point` as an explicit property, not `Cf`, all combining marks, or an unqualified claim of visible width. It covers both U+034F and U+180E. It also includes legitimate joiners, variation selectors, and other characters used in normal text, so membership must remain an observation rather than a phishing verdict. [Property definition and ranges](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/data/unidata/DerivedCoreProperties.txt#L10923-L10971).

The inspected development data file identifies itself as Unicode 18.0.0. A production choice must separately select and pin a released Unicode data version. Do not quietly take current development data or call it a stable release. A generated interval table provides reproducible membership independent of the runtime's Unicode version. Runtime property escapes can also work if the supported runtime and its Unicode version form an explicit tested contract.

A module named `unicode-default-ignorable-code-point.ts` would describe an implementation of a Unicode property. It should not be called an ICU or VS Code port unless their actual code was copied or translated. A source comment should link the pinned data file, identify the chosen Unicode version, describe table generation, and distinguish classification from local stuffing thresholds.

For a broader classifier, the existing VS Code table is reusable and covers the two relevant code points. It includes visible-width spaces and rendering-dependent characters outside a strict default-ignorable definition. That is useful only if the observation says what the table means. Keep its data provenance separate from an independent Unicode-property implementation.

Before selecting thresholds, the acceptance corpus needs benign multilingual text, emoji joiner sequences, variation selectors, legitimate combining marks, isolated invisible characters, long repeated runs, supplementary-plane characters, and malformed surrogate cases. Preserve original text offsets and expose bounded evidence without silently truncating counts. These are local acceptance requirements, not behaviors established by either upstream phishing detector.
