# Unicode obfuscation checks in established mail filters

Research date: 2026-09-27. Scope: source inspection of Rspamd and Apache SpamAssassin for decoded subjects and text bodies. No private email, addresses, identifiers, or URLs were used. Sublime was excluded. These are development-branch snapshots, not claims about every deployed release.

## Finding

Both projects contain useful precedents, but neither reviewed implementation is a ready-made, faithful port of a general invisible-character stuffing detector. SpamAssassin has a small, portable rule for interleaved zero-width characters. Its character set excludes U+180E and U+034F, and its pattern does not count a single long padding run. Rspamd provides better examples of retaining original text, distinguishing evidence from a verdict, and testing legitimate multilingual content. Its checks depend on MIME processing, word tokenization, language detection, and ICU.

A direct translation must preserve those limits. Expanding a character set, changing a threshold, or replacing word scoring with a whole-message count is a new detector that needs its own tests. Neither product was run against the private incident, and no claim here establishes whether its complete engine would catch that message.

## Source snapshots

- [Rspamd repository](https://github.com/rspamd/rspamd), commit [`763b21fbd5691ffca33cadd4de5c4394910d6a03`](https://github.com/rspamd/rspamd/tree/763b21fbd5691ffca33cadd4de5c4394910d6a03), dated 2026-09-26.
- [Apache SpamAssassin repository](https://github.com/apache/spamassassin), commit [`ee5a7396bbac49c6b2d116747e352523a98e73e6`](https://github.com/apache/spamassassin/tree/ee5a7396bbac49c6b2d116747e352523a98e73e6), dated 2026-09-26.

The following links pin source lines to those commits.

## SpamAssassin has a small rule worth studying, with specific limits

[`UNICODE_OBFU_ZW` and `UNICODE_OBFU_ZW_MANY`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/rulesrc/sandbox/jhardin/20_misc_testing.cf#L3136-L3151) use a Perl byte-pattern rule followed by Boolean meta rules. Both names also appear in [`rules/active.list`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/rules/active.list#L1764-L1767). Their source directory being named `sandbox` does not establish that the rules are inactive.

The pattern looks for two hidden-character runs around one to eight ASCII letters, digits, or whitespace characters, with ASCII or whitespace on both sides. Its byte alternatives are U+200B, U+200C, U+200D, U+FEFF in UTF-8, plus the raw byte `0x9d`. It is not a Unicode property matcher, and it does not match U+180E or U+034F.

The rule engine counts non-overlapping matches and stops at ten. The first meta rule requires more than one hit, then excludes several list, transport, subscription, and DKIM signals. The second requires more than nine hits and excludes a reverse-DNS signal. The `!__DKIM_EXISTS` condition in the first rule matters for provider-generated messages: copying it would exempt messages merely because that helper symbol is present. It is not a test that authentication makes the message harmless.

The rule-source scores of 3.5 and 3.0 are not the effective-score story. The checked-in [generated score file](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/rulesrc/scores/72_scores.cf#L402-L403) gives `UNICODE_OBFU_ZW` four values of 0.001 and `UNICODE_OBFU_ZW_MANY` values of 0.498, 0.001, 0.498, and 0.001. Those values depend on the engine's score set. They cannot be transplanted as an Angry Carp decision threshold.

### Input and control flow

The [body-rule contract](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/Conf.pm#L3215-L3240) specifies decoded text MIME parts, quoted-printable and base64 decoding, HTML-to-text rendering, whitespace normalization, and byte strings. Subject is included by default. Paragraphs are flattened and long lines split around 2 kB, which can interrupt a match. Charset normalization affects the bytes supplied to the rule.

[`get_body_text_array_common`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/Message.pm#L1476-L1537) decodes each part, applies configured scan-size truncation, joins parts, normalizes whitespace, converts to UTF-8 bytes when needed, splits lines, and caches the resulting array on the message. This is already processed input, not a scan of the unchanged source.

[`do_body_tests`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/Plugin/Check.pm#L756-L809) reads rule configuration hashes and generates the matching loop. `multiple maxhits=10` resets each line's regex position, counts matches across the lines, records hits, and exits the labeled loop at the cap. There is no rule-specific network request, lock, or persistent mutable detector state. The surrounding engine owns configuration, execution, and message results. A TypeScript port needs neither its code generation nor Perl's byte-regex conventions.

The ten-hit cap bounds result counting, not every unsuccessful regex search. A port would still need an input limit and explicit behavior for truncation. Source inspection here did not establish a worst-case regex runtime bound or test the full engine's timeout behavior.

### Synthetic check of the actual pattern

An offline Perl experiment used the pattern above without modification. Each generated Unicode string was encoded to UTF-8 bytes before matching. No MIME parser or whole spam engine was involved.

| Character | Twelve copies of `a<character>b<character>c ` | `Review ` + 2,000 copies + ` account` |
| --- | ---: | ---: |
| U+180E | 0 matches | 0 matches |
| U+034F | 0 matches | 0 matches |
| U+200B | 12 matches | 0 matches |
| U+200C | 12 matches | 0 matches |
| U+200D | 12 matches | 0 matches |
| U+FEFF | 12 matches | 0 matches |

The table reports uncapped regex matches. The engine would stop at ten. This demonstrates the pattern's limits, not a product-level false negative. The inspected source did not yield a dedicated regression test for these exact rules.

The separate [`LONG_INVISIBLE_TEXT`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/rulesrc/sandbox/jhardin/20_misc_testing.cf#L2573-L2616) rules inspect HTML hiding styles. Comments explicitly discuss legitimate mail with hidden text. These are not replacements for a decoded plain-text padding check.

## Rspamd separates originals, normalized words, and observations

The [plain-text processing path](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/message.c#L779-L808) converts the parsed MIME content and rejects the part from subsequent text processing when conversion fails. The [part dispatcher](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/message.c#L1230-L1291) distinguishes HTML from plain text and normalizes after processing. A detector attached after normalization must know which original observations remain available.

The [newline and zero-width scan](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/message.c#L281-L343) iterates UTF-8 code points, records a task-level `BAD_UNICODE` flag, adjusts space counters, and strips recognized characters. Its [`IS_ZERO_WIDTH_SPACE`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/str_util.h#L564-L572) macro contains U+200B, U+200C, U+200D, U+FEFF, and U+00AD. It excludes U+180E and U+034F. The flag is not itself a phishing verdict.

### The chartable detector

[`chartable.cxx`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/plugins/chartable.cxx#L184-L193) defines a small per-word result with a score, Latin and non-Latin letter counts, and two Boolean observations. Word objects retain original, normalized, and Unicode representations plus bit flags.

The [character scan and ICU gate](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/plugins/chartable.cxx#L340-L527) track scripts, digit sets, and combining marks. Cheap observations decide whether to call ICU. The call prefers original text over normalized text. This is useful engineering: normalization should not erase the evidence that determines whether a deeper check runs.

The [`chartable_mark_probe`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/plugins/chartable.cxx#L273-L332) tracks a preceding base and whether a nonspacing mark has been seen. It accounts for a decomposable base contributing a mark after NFD. It does not count all invisible characters. U+034F being a nonspacing mark is relevant to this distinction, while U+180E is a format character. Neither Unicode category alone means malicious text.

The [part scorer](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/plugins/chartable.cxx#L580-L650) sums word scores, divides by the number of words, caps the result at one, and compares it with a configured threshold. Individual word badness is capped at four. Whole-word confusable skeletons can be recorded as candidates without adding a verdict. The [callback](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/plugins/chartable.cxx#L660-L731) uses language confidence to avoid penalizing legitimate diacritics, separately processes subject metadata, and caps a subject-only contribution at 0.25. These are system-specific scoring choices, not ready-made stuffing thresholds.

### Failure behavior, memory, and concurrency

The [ICU adapter](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/cxx/utf8_util.cxx#L38-L109) owns a `USpoofChecker`, checks ICU status codes, closes resources on failure, and returns `-1` for unusable state, oversized input, or failed checking. The caller skips ICU-derived score additions on that sentinel. A faithful port must distinguish unavailable analysis from a clean result.

[Module initialization](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/plugins/chartable.cxx#L96-L113) creates a configuration-owned checker and registers its destructor with a memory pool. The examined word and part callbacks have no explicit locks. That does not establish thread safety of the entire engine. A local TypeScript counting function with immutable tables and per-call counters does not need this ownership machinery or locks.

The [normalizer](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/cxx/utf8_util.cxx#L173-L251) is a separate concern. It lazily fills a static ICU set and freezes it, deliberately leaves ZWJ out, and contains the literal `0xFEF`. It therefore does not even use the same character set as `IS_ZERO_WIDTH_SPACE`. Blindly copying a nearby normalization routine would silently change detection semantics. No concurrency fix or judgment about that upstream initialization is proposed here.

[Functional tests](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/test/functional/cases/107_chartable.robot#L21-L128) cover Slovak, Hindi, combining marks, mixed scripts, long words, subject metadata, normalization hiding mixed digit sets, and legitimate non-Latin URLs. They are strong examples for selecting both positive and negative fixtures. They do not establish coverage for all default-ignorable padding. No Rspamd build or full test run was performed in this research.

## What a TypeScript adaptation can honestly claim

`spamassassin-unicode-obfu-zw.ts` would be an appropriate provenance-based name only for a faithful implementation of that rule. It would need UTF-8 byte semantics, matching boundaries, hit caps, and clearly defined treatment of the upstream meta-rule exceptions. A whole-message Unicode counter with broader character coverage should instead have a descriptive name and say it was informed by these precedents. Calling it a one-to-one port would be false.

`rspamd-chartable.ts` would imply much more than a hidden-character counter. A faithful translation would need equivalent tokenization, retained originals, language context, ICU spoof behavior, script properties, and score aggregation. JavaScript Unicode property regexes do not reproduce that complete pipeline. Porting the whole module is disproportionate to the initial stuffing gap.

The smallest supported design direction is a pure, bounded scan of the decoded subject and each text body before destructive normalization. It can retain code-point counts and bounded positions, then pass observations to a separate assessment decision. That direction borrows the separation of observations and verdicts, not an existing empirically validated threshold. It still needs synthetic U+180E and U+034F cases, multilingual negatives, emoji joiners, legitimate preview padding, empty input, malformed decoding, and truncation tests. Source review alone cannot choose a reliable threshold.

## Attribution and copying

Rspamd's reviewed files carry Apache-2.0 headers, and its [license](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/LICENSE.md) governs copying. SpamAssassin supplies an [Apache-2.0 license](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/LICENSE#L90-L124) and a [NOTICE file](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/NOTICE).

A translation is not made compliant by a GitHub comment alone. A copied implementation needs the applicable license, retained notices, prominent modification notice, and applicable NOTICE attribution under the upstream terms. Its source comment can additionally identify the original symbol, pinned GitHub file and lines, upstream commit, and intentional deviations. This document proposes no copied implementation and makes no compatibility conclusion for the repository's eventual distribution.
