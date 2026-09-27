# Source-level design for phishing warnings

Reviewed 2026-09-27. This follows the [warning design review](security-warning-redesign.md).
The task is to identify reusable engineering, not to rename generic warning
counts as a phishing verdict. Existing local checkouts were used; no private
email or candidate URL was fetched. All upstream links below are pinned.

## Reuse decisions

| Source | Useful piece | Decision | Why not a complete port? |
| --- | --- | --- | --- |
| Chromium | A supplied threat reason selects named warning fields | Adapt the data flow | Browser navigation, UI policy, metrics and preclassified threat inputs do not match our analyzer |
| Rspamd | Explicit combinations of named signals | Borrow the rule approach | Its expression language, scores, Lua conditions and configuration reloads are unnecessary for a small fixed rule set |
| ESLint stylish | Severity-driven styling and explicit color capabilities | Small adapter is directly translatable; tested in a temporary probe | Our Node call already supplies the useful behavior; its table formatter and width function do not fit |
| Snyk CLI | A severity argument selects color before text composition | Borrow the interface, with a stricter type | Unknown severity falls back to low; that is inappropriate for an unknown phishing assessment |

No upstream source inspected here provides the proposed Google redirect plus
concealment classifier. That rule would be local policy, even if its composition
follows Rspamd's design. A 1:1 translation cannot supply missing detection policy.

## Chromium: boundary assumptions matter more than class names

Revision: `fcd1720dfbc767af07055b27f303207fab09c45d`.

### Control flow and data structures

[`BaseBlockingPage`](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/safe_browsing/content/browser/base_blocking_page.cc#L47-L71)
receives an unsafe-resource collection and owns a `SafeBrowsingLoudErrorUI` through
`unique_ptr`. It computes an interstitial reason before constructing the UI.

[`GetInterstitialReason`](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/safe_browsing/content/browser/base_blocking_page.cc#L166-L195)
scans already-classified resources. Billing and malware return when encountered;
unwanted-software findings set a flag; otherwise the final result is phishing.
This is not an arbitrary-email classifier. An empty input would reach that
phishing fallback, while the constructor also assumes the collection has a first
element. Copying these assumptions into our evidence handling would be a bug.

[`BaseSafeBrowsingErrorUI`](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/security_interstitials/core/base_safe_browsing_error_ui.h#L28-L114)
provides a threat enum, display options and an interaction map. Its header
explicitly separates display from determining which error applies.
[`PopulateStringsForHtml`](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/security_interstitials/core/safe_browsing_loud_error_ui.cc#L74-L126)
switches on that enum and fills a `base::DictValue` for the HTML template.
[`PopulatePhishingLoadTimeData`](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/security_interstitials/core/safe_browsing_loud_error_ui.cc#L281-L294)
selects a heading and explanatory paragraphs. No English prefix matching decides
the threat or its appearance.

### Errors, lifetime and concurrency

[`CommandReceived`](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/safe_browsing/content/browser/base_blocking_page.cc#L107-L131)
parses a command string into an integer, asserts success with `DCHECK`, then casts
to an enum. This browser-internal assumption is not a substitute for validating
an externally supplied selection with our existing Valibot schema.

[`HandleCommand`](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/security_interstitials/core/safe_browsing_loud_error_ui.cc#L128-L251)
checks whether proceeding is disabled. A prohibited proceed command takes the
back-to-safety path. It distinguishes pending navigation from a committed page.
That lifecycle has no counterpart in a CLI that never opens message links.

The UI constructor records display metrics and owns its interaction map; its
destructor records shutdown metrics. The reviewed presentation methods contain
no mutexes. This is a statement about these methods, not a claim that Chromium
is single-threaded. Do not import its navigation state, static unsafe-resource
map or controller pointers into a synchronous report formatter.

### Translation judgment

A TypeScript adaptation should preserve the direction of dependency:
assessment data selects presentation. It should not reproduce the browser class
hierarchy or `DictValue` string-key interface. Use a small discriminated union
for any new assessment state, retain evidence IDs, and distinguish incomplete
checks from a phishing conclusion. Unexpected state must not fall through to
phishing or safe.

The inspected files carry Chromium BSD-style notices. An actual source copy
requires the repository license and attribution. This review adopts no Chromium
code; a shared design principle is not claimed as a source translation.

## Rspamd: an expression engine has costs a predicate does not

Revision: `763b21fbd5691ffca33cadd4de5c4394910d6a03`.

### Evaluation and algorithms

[`composites_manager::add_composite`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites_manager.cxx#L133-L255)
parses expressions, registers derived symbols, and associates scores and groups.
[`process_single_symbol`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L594-L769)
looks up an existing symbol, recursively evaluates a composite dependency,
matches option constraints, and runs any Lua condition. Distinct constraints
can match distinct options: this is not a join on one URL occurrence.

[`composites_foreach_callback`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L902-L977)
uses two checked-vector entries per ID for evaluated and matched state, then
inserts a matched result once. Recursive evaluation temporarily marks a node
checked; a cycle without a matched result resolves to zero. This prevents
unbounded recursion rather than reporting a configuration-time cycle error.

Removal requests are collected during evaluation and resolved afterward by
[`remove_symbols`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L980-L1069).
Removing a symbol marks it ignored; removing weight changes its contribution.
The engine also schedules first- and second-pass rules according to dependencies
on postfilter symbols. We have no need for this scheduling or score arbitration
in a single pure rule over completed observations.

### Error behavior worth changing in any port

The [atom parser](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L261-L513)
returns an error for incomplete syntax, but an invalid option regex is logged
and omitted while parsing continues. That can weaken a filter. A future local
configurable engine should reject such a rule instead. Malformed Lua conditions
are rejected at load time; runtime condition failures become unmatched atoms.
That error must not become a clean-result claim in our output. Static policy
validation occurs after some registration work, so not every failed addition
is an atomic rejection.

### Data ownership, reloads and locks

Each evaluation holds per-metric checked bits, pending removals and a shared
pointer to a configuration generation. Expressions live in a configuration
memory pool. Staged generations clone composite objects while sharing expression
pointers. [Publication](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites_manager.cxx#L1268-L1308)
explicitly relies on single-threaded libev and uses plain assignment. Shared
ownership keeps objects alive; it is not a reader/writer lock.

The underlying [expression evaluator](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/expression.c#L1565-L1625)
mutates AST values, flags and evaluation counters, and can reorder branches.
Published configuration therefore does not imply a wholly immutable evaluator.
A parallel port would have to address that state explicitly. No lock calls
were found in the inspected composites files.

### Translation judgment

Borrow an explainable derived result over recorded evidence. For the current
need, use a direct same-link predicate with retained evidence IDs. Do not import
an expression parser, Lua/UCL bindings, mutable ASTs, generation reloads or
symbol-removal policy. These are useful for Rspamd's configurable filter system,
not prerequisites for a fixed combination check.

The inspected composite files carry `Copyright 2025 Vsevolod Stakhov` and an
[Apache-2.0 notice](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L1-L15).
Keep those notices if adapting code. No engine code was copied in this review.

## ESLint: a direct port is possible, but not automatically useful

Revision: `29585ceba7ad35368d1b763bd1e80d899f28842c`.

[`getStyleText`](https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/lib/cli-engine/formatters/stylish.js#L19-L30)
returns one of three closures: Node's automatic stream validation, forced style,
or identity. It has no stateful lifecycle, I/O, retries or locks. The surrounding
formatter [selects error versus warning from severity and fatal fields](https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/lib/cli-engine/formatters/stylish.js#L64-L139),
keeps counts in local variables, and promotes the summary color after seeing an
error. It does not classify diagnostics by reading their message text.

A temporary translation retains the name `getStyleText`, its three branches and
Node options in `/tmp/angry-carp-warning-port-probe/stylish.ts`. Only module syntax
and TypeScript annotations differ. The upstream MIT license is beside it, and
the file comment links to the original source. A test extracts the inspected
upstream function and compares all three branches across four styles, with
literal assertions for colored and colorless results. The probe passes Node's
test runner and strict TypeScript checking.

Do not move this helper into production merely to have a port. Angry Carp
already computes an explicit color boolean and invokes Node directly. Adding a
closure would not fix our text-to-style coupling. The useful change is to apply
the style using the known role before the words lose that context.

Do not copy ESLint's `stringLength`: it strips terminal sequences and counts
JavaScript string length, which is not a general grapheme-cell width measure.
Its legacy Node color workaround is also unnecessary on our Node 24 baseline.
Keep our maintained wrapping dependency and control-character escaping.

## Snyk: semantic input, but an unsuitable fallback

Revision: `2543307acffce806166a8c6920f8ab78eca29cf5`.

[`createSeverityBasedIssueHeading`](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/legacy-format-issue.ts#L80-L112)
receives severity, issue kind and package identity explicitly. Its named heading,
description and evidence-path fields precede string assembly.
[`colorTextBySeverity`](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/snyk-test/common.ts#L94-L101)
is already TypeScript: it lowercases a string and uses a color table, falling back
to low severity. Copying that fallback would conceal an unknown assessment.
Use a total mapping over a typed role instead. The helper itself has no locks or
resource cleanup; those concerns belong to other parts of Snyk, not this function.

The repository uses Apache-2.0. No Snyk source was copied. A future adaptation
must retain applicable copyright, license and NOTICE material, not just a link.

## Smallest coherent change to Angry Carp

The current `lineStyle` parses final English wording and indentation. Delete it
when callers carry the style directly. Do not retain it as a compatibility path.
A locally owned line record containing text and a trusted style is sufficient;
there is no need for a component framework, abstract renderer, event bus or
browser-style controller.

Keep this order: escape untrusted controls, wrap visible text, apply trusted
styles, join layout lines. Styles cannot bypass escaping. Do not use ANSI escape
strings as a way to smuggle style through the current whole-line sanitizer.
Migrate `formatAnalysis`, `formatAssessment` and their common rendering helper
together. CLI capability decisions remain at the CLI boundary.

Remove the generic sign-in advice rather than building a recommendation engine.
Replace vague sign-in wording with its consequence. Keep any factual caveat that
changes interpretation, such as an unexamined redirect destination. Existing
recorded finding text, machine evidence and selectable IDs remain distinct from
presentation copy.

A likely-phishing assessment is a separate decision from that styling cleanup.
Our existing `routeAnalysis` answers whether assessment is needed, not whether a
message is phishing. Do not reinterpret `assessment_required` as a verdict.
The `links` observations already hold sign-in mechanism, hidden-address counts
and recipient lookalikes on one record. That allows same-link correlation without
new extraction or network calls. A set of global finding codes alone loses this
association and can combine unrelated links incorrectly.

If a combination rule is adopted, it belongs with reusable analysis policy and
must produce a stable rule identity and supporting evidence IDs. It needs a
clear contract for saved and model-visible results; a terminal-only verdict
must not disagree silently with the machine interface. Whole-message context
and incomplete checks are independent dimensions: known suspicious evidence
survives a DNS failure, while a DNS failure cannot manufacture that evidence.

## Validation before adopting code

- Existing fixtures must keep byte-for-byte machine output unless a separately
  specified assessment contract changes it.
- Editing headline wording must not change color selection. Test roles directly
  and retain a real CLI terminal test for the capability boundary.
- A strong combination must match the same relevant link and message context.
  Benign SSO, quoted attacks, ordinary soft hyphens and unrelated links are
  negative cases. Repeated signals must not multiply the verdict.
- Unknown evidence IDs still fail selection validation. Unknown finding codes
  remain visible; neither unknown data nor incomplete checks may become safe by
  default.
- Formatting remains synchronous, deterministic and free of I/O. No shared
  mutable cache means no lock, invalidation policy or new disposal path is needed.

The research phase added documentation and an isolated translation probe only.
The subsequent implementation replaced wording-based styles with explicit line
styles and added a same-link finding. It borrowed these patterns without copying
the upstream engines. See the [current spec](../planning/specs/terminal-output.md).
The GIF remains a separate follow-up.
