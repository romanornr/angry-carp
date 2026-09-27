# Engineering precedents for invisible Unicode detection

Research date: 2026-09-27. This is source research and a proposed first increment,
not an implemented detector. It follows the
[delegation phishing gap report](delegation-phishing-workflow-gaps.md).
All examples are synthetic. No private message contents or identifiers belong here.

## What to reuse

The reviewed projects provide useful components, but no reviewed check is a
complete, unchanged solution for the reported combination of U+180E stuffing
and U+034F inserted into a brand name.

- [Mail-filter source review](unicode-mail-filter-precedents.md) examines
  Rspamd and SpamAssassin, including decoding, character sets, scoring,
  experimental-rule status, bounds, and licenses.
- [Unicode implementation review](unicode-inspection-precedents.md) examines
  ICU and VS Code, including character tables, offsets, scan limits,
  concurrency, and TypeScript reuse.

These reviews contain pinned GitHub file links. Their scope is the identified
functions and rules, not a verdict on everything each product can detect.
Sublime was excluded as requested.

Rspamd and SpamAssassin show how to collect signals during mail processing
and apply policy separately. Their reviewed zero-width character sets omit
both case characters. ICU's `USPOOF_INVISIBLE` check detects a different
condition, repeated nonspacing marks in a decomposed combining sequence.
VS Code is a useful TypeScript precedent, but its editor-oriented scan cap
cannot become a limit on complete message statistics.

## A direct port has to preserve the actual behavior

A faithful translation can preserve a small upstream function. Expanding its
character set, changing its counting limit, or replacing its exceptions makes
it an adaptation. That can be the right change, but the file header must name
the differences. Passing one suspicious example does not establish fidelity.

For copied code, retain the upstream copyright and license notices, add the
required license file, and link the exact commit and function in a code
comment. A GitHub link alone is not license compliance. A translation also
does not remove the original license obligations.

Use an upstream-derived filename only for code actually derived from that
source. For example, an extracted VS Code classifier adaptation could use
`vscode-invisible-characters.ts`, with its reduced scope explained in the
header. A new mail statistics function should have a descriptive filename
such as `inspect-default-ignorables.ts`. It should not be named after ICU's
spoof checker when it implements a different check. These are proposals, not
new files or a settled API.

## Recommended first increment

Start with bounded observations of default-ignorable characters in decoded
subjects and plain-text bodies. Preserve the original text and collect
evidence before removing or normalizing characters. Keep classification and
the decision to request assessment separate.

The proposed scan uses local counters and a bounded sample of positions.
It records total code points, matching code points, counts by character,
the longest matching run, and source locations. Counts must cover all
successfully scanned text even after the sample is full. Define whether
whitespace belongs in any ratio denominator. Do not call every unmatched
code point a visible glyph.

Positions should explicitly use UTF-16 offsets into the decoded source,
matching the existing domain inspection convention. Iterate by code point
and advance offsets by the string length of each code point, so supplementary
characters occupy two UTF-16 units. Keep source part and header identifiers
alongside offsets. Do not include arbitrary message snippets in public output.

This scan needs no shared mutable state, network operations, or locks.
Immutable classification data can be shared. Counters and samples belong to
one invocation. A full body-sized array of matches is unnecessary.

Do not treat one default-ignorable character as proof of phishing. Joiners,
variation selectors, and combining grapheme joiners have legitimate uses.
Extreme repetition can justify assessment without claiming a malicious
destination or account compromise. Thresholds need calibration against
benign mail before they become policy.

## Integration constraints found in Angry Carp

The inspected working tree is based on commit
`9ef9297b61b4694b987beda18467ad2cdd83d3c9` and contains unrelated uncommitted changes.

- `lib/src/email-analysis/parse-message.ts` retains header values from raw
  header lines. A subject scan needs a bounded decoded-header path that
  handles encoded words and preserves the raw evidence. Scanning the
  encoded representation would miss the characters of interest.
- The parser already decodes MIME text bodies with a fatal `TextDecoder`
  and records unavailable content. Its limits include 512 KiB per text
  part, 10 MiB message and decoded-byte limits, and 128 parts. Reuse these
  constraints instead of adding an unbounded second decoding pass.
- A decoding error or an exhausted scan budget must remain an explicit
  coverage limitation. Neither means that a field contains zero suspicious
  characters. Existing routing can request assessment for a material gap.
- `lib/src/lookalikes/compare-domains.ts` already inspects
  `Default_Ignorable_Code_Point`, `Cf`, and `Cc` before IDNA conversion.
  Reuse its evidence conventions where appropriate, but avoid copying a
  domain-specific policy into prose inspection.
- `lib/src/email-analysis/observations.ts` currently records normalized URL
  hostnames. Preserving original URL spelling is a separate requirement.
  A subject and body statistics check does not fix that loss or implement
  SAML redirect analysis.

## Local verification and remaining tests

A synthetic property probe ran on Node 24.15.0, Unicode 17.0. Both U+180E
and U+034F matched `Default_Ignorable_Code_Point`. U+180E matched `Cf`;
U+034F matched `Mn` and did not match `Cf`. U+200C and U+FE0F also matched
the default-ignorable property, illustrating why membership alone is not a
phishing verdict. U+E0100 occupied two UTF-16 units.

This verifies the local runtime's classification, not a production detector.
Record the Unicode data version in future reproducible results, or use
versioned tables if cross-runtime consistency is required.

Before implementation is accepted, test encoded and unencoded subjects,
plain-text stuffing, a single embedded U+034F, valid joiner use, emoji
variation selectors, supplementary characters, malformed encodings, and
part limits. Exercise the public analysis result so a synthetic lure reaches
assessment with a concrete reason. Also verify that benign examples do not
become phishing verdicts merely because they use Unicode.

## Additional Exa lead

Exa also found Stalwart. A targeted inspection of its
[subject analysis source](https://github.com/stalwartlabs/stalwart/blob/a0053a70de9d1c3506c0f9aee68f49e721e29885/crates/spam-filter/src/analysis/subject.rs)
shows separate raw-header encoding checks, decoded subject counters, and
tags written to a per-message context. That function is not an
invisible-stuffing detector. Its header declares
`AGPL-3.0-only OR LicenseRef-SEL`, so it is not interchangeable with the
permissively licensed candidates for a direct copy. No Stalwart code was
copied, and the rest of its classifier was not audited.

## Implemented first increment

The subsequent working-tree implementation uses a local property counter in
`inspect-default-ignorables.ts`, the existing Unicode skeleton dependency,
and libmime's existing decoder. It does not copy VS Code, ICU, or mail-filter
code. Code comments link the upstream ideas and distinguish them from local
policy. The [analysis guide](../email-analysis.md#unicode-concealment-and-sign-in-links)
records actual thresholds, limits, disclosure behavior, and remaining scope.

The source review continued during implementation. Mailsplit's `getDecoded`
name does not mean RFC 2047 words are decoded. Its underlying
[`decodeHeader`](https://github.com/nodemailer/libmime/blob/75c3f3e9ac7303dd8def5c79bb4e4f823225943b/lib/libmime.js#L394-L408)
only splits and unfolds a header. The implementation therefore calls
[`decodeWords`](https://github.com/nodemailer/libmime/blob/75c3f3e9ac7303dd8def5c79bb4e4f823225943b/lib/libmime.js#L348-L382)
explicitly. libmime 5.4.4 is now a direct dependency at the already-installed
version; only its declaration package was newly installed.

Synthetic end-to-end tests first reproduced `no_concerns_detected` with
successful network fixtures. The implemented findings then changed the
result to `assessment_required` because of concerns, independently of
network failures. Negative cases include ordinary SSO, legitimate joiners,
and large emoji sequences. These are regression tests, not a measured
production detection or false-positive rate.

SSO and recipient-lookalike inspection are deliberately narrower than the
incident narrative. Google documents
[separately configured IdP sign-in URLs](https://knowledge.workspace.google.com/admin/apps/setting-up-sso).
No configured destination is inferred from an opaque profile or a hint.
Template injection, brand identification, and general SSO-provider coverage
remain open requirements. No conclusion about Sublime was added.

### The existing Unicode dependency also detects the synthetic examples

A local temporary clone of `moderation-api/unicode-spoofing` at its v0.4.0
commit `df35416fd20a2011d1e9fa59f4d2a864e11449a2` supplied an additional
precedent. Its
[`skeleton`](https://github.com/moderation-api/unicode-spoofing/blob/df35416fd20a2011d1e9fa59f4d2a864e11449a2/src/confusables.ts#L1-L35)
builds a code-point-to-string map once, then applies NFD, mapping, and NFD
again per call. The new recipient check calls this installed implementation.
It does not copy or rename it.

Its broader
[`analyze`](https://github.com/moderation-api/unicode-spoofing/blob/df35416fd20a2011d1e9fa59f4d2a864e11449a2/src/analyze.ts#L447-L676)
uses token processing and per-input masks. A separate pass finds invisible
runs outside words, while symbol adjacency protects emoji sequences.
[Upstream tests](https://github.com/moderation-api/unicode-spoofing/blob/df35416fd20a2011d1e9fa59f4d2a864e11449a2/test/invisible.test.ts)
include U+180E, U+034F, isolated runs, and legitimate writing systems.

Running the installed v0.4.0 package on synthetic inputs produced:

| Input | `spoofed` | `signals.invisible` |
| --- | --- | --- |
| `Review `, 2,000 U+180E characters, then ` account` | true | true |
| `Goog`, one U+034F, then `le` | true | true |
| Persian text with a joiner and 1,100 emoji joiner sequences | false | false |

This is evidence against a general claim that existing software misses the
case signals. The package already detects these synthetic patterns. Angry
Carp previously used selected domain checks rather than feeding decoded
subjects and bodies into its text analyzer.

The local counter remains separate because the required output is full-field
statistics with bounded examples, rather than raw affected words, a rewritten
body, or the package's broader `spoofed` policy. This is a narrower engineering
choice, not a claim to have invented a better Unicode detector. The upstream
source was read from a temporary clone; no clone or private evidence was added
to the repository.

### Implementation verification

The full repository test command passed 195 tests across the library, CLI,
agent, and repository scripts. Workspace type checks and lint passed. Focused
analysis tests also passed after the final metadata change. `git diff --check`
passed. A CodeRabbit review was attempted against an isolated temporary copy
of this change, but the service rejected the configured organization with a
membership error. No external review result is claimed. No commits or pushes
were made.

### Claude review and original-message retest

Claude reviewed the implementation with no blocking findings. Follow-up fixes
cover case-insensitive local-part resemblance, Delivered-To and X-Original-To
recipient evidence, and URL-parser-compatible whitespace and separators.
Recipient matching remains a resemblance signal and does not establish
mailbox equivalence. Regression tests cover each correction.

The previously acquired original was then analyzed through the rebuilt CLI.
Its digest matched the prior acquisition. The result was
`assessment_required` with reason `concerns_detected` and no material coverage
gaps. It recorded subject and body stuffing, interrupted ASCII words,
invisible URL authority characters, and a login-hint recipient lookalike.
The Google SAML profile was informational. This confirms an alarm independent
of lookup failure on this one original, not a general detection-rate claim.
The original, full analysis, structured assessment, and source digests remain
in private temporary storage. No candidate link was fetched.

CSS visibility, legitimate soft-hyphen calibration, and retention of partial
evidence from malformed subjects remain follow-up work. A malformed
subject currently produces a material gap, so it cannot silently finish as
fully checked.

### HTML text extraction increment

A follow-up source inspection of the existing temporary Rspamd clone found
[`html_append_parsed`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L1870-L1950)
and the following tree traversal. They decode HTML entities, keep visible and
hidden text in different buffers, and record transparent-text statistics.
This is a useful extraction precedent, not evidence that Rspamd detects this
specific delegation attack.

Angry Carp already traverses a parse5 tree in `extract-links.ts`. The implementation now
reuses that traversal to collect bounded text evidence with source and quote
context. Tests cover numeric entities, words split across inline elements,
script and style exclusions, and hidden preview text. See
[the extraction contract](../email-links.md#body-text-for-unicode-inspection).
A DOM text walk cannot claim to reproduce what every email client renders.
Do not strip all markup with a regex or introduce an independent parser.

A targeted Exa search for delegation-invitation and SAML-profile abuse rules
did not establish a reusable implementation for proving notification-template
injection. Search results about SAML assertion validation were not relevant
email detectors. Establish the notification's variable-field boundaries and
benign examples before adding that allegation as an automatic finding. This
limited search does not establish that no such implementation exists.
