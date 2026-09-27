# Terminal-output source review

Researched 2026-09-27. Actual renderer sources were read at the pinned commits
below. This supports a [draft spec](../planning/specs/terminal-output.md), not
an approved verdict policy. No source code was copied or changed.

The upstream programs were not run against mail and their complete test suites
were not executed. The Node color experiment and local dependency inspection
are identified separately. Temporary clones stayed under /tmp.

## Main findings

- None of the six application renderers is a useful drop-in TypeScript port.
  Their grouping, brief/detail separation and omitted-count patterns transfer;
  their vulnerability models, severity scales and scan exit codes do not.
- ESLint stylish and Grype do not start with a summary. Snyk varies by path.
  The earlier verdict-presentation note overgeneralizes this point.
- The proposed top-three list is an editorial draft, not an upstream standard.
  Snyk caps evidence paths and osv-scanner hides policy-selected findings.
- TTY and NO_COLOR behavior varies, sometimes even within a single tool.
  Resolve our capabilities explicitly rather than inheriting global defaults.
- Preserve incomplete-check information beside the summary. No findings is not
  the same as all checks completing, and neither establishes email safety.

## JavaScript and TypeScript renderers

Research only. No repository files changed or commits created. Sources cloned under `/tmp/angry-carp-output-sources/`. These are source observations, not decisions about Angry Carp's verdict levels, advice policy, or Flue presentation.

Pinned revisions:

- ESLint `29585ceba7ad35368d1b763bd1e80d899f28842c`.
- npm-audit-report `2354f8cfe5b8fd46a41de94b802042b37facd2d1`.
- Snyk CLI `2543307acffce806166a8c6920f8ab78eca29cf5`.

### ESLint stylish

[Formatter, lines 64–184](https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/lib/cli-engine/formatters/stylish.js#L64-L184) accepts result arrays containing `filePath`, message arrays, and aggregate error/warning/fixable counts. It skips empty message groups, preserves result and message order, emits an underlined filename and table per file, then a count and optional fix hint. No sorting or truncation occurs. The summary is last, not first. Zero problems returns an empty string. Fatal messages take the error branch. There is no general partial-result/error-recovery contract here; malformed inputs are not caught.

[Color helper, lines 19–29](https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/lib/cli-engine/formatters/stylish.js#L19-L29) uses `node:util.styleText`. An omitted color setting delegates stream validation to Node; explicit true bypasses validation; false returns text unchanged. TTY and environment interpretation therefore belong to the Node version, not a local NO_COLOR check. The formatter always retains the cross symbol when it emits a summary; there is no ASCII fallback. Error/warning words retain meaning without color.

[Width helper, lines 31–48](https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/lib/cli-engine/formatters/stylish.js#L31-L48) strips ANSI before measuring JavaScript string length. [Table, lines 35–69](https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/lib/shared/text-table.js#L35-L69) caches cell lengths, computes maximum widths, and pads columns. It neither consults terminal columns nor wraps text; UTF-16 length is not full Unicode display width.

Reuse judgement: adapt small presentation/color helpers if useful; copying the whole formatter would import file/line/rule/count assumptions that email findings do not have. The grouping-and-summary pattern can be independently implemented. The source does not justify a top-three cap or summary-first layout. Avoid porting the table unless a real column layout is needed.

[MIT license](https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/LICENSE) names OpenJS Foundation and other contributors. A copied/substantially adapted portion needs that copyright and permission notice retained. The [table header](https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/lib/shared/text-table.js#L1-L31) has its own text-table lineage and MIT notice; retain those if copying it. Follow local `lib/licenses/README.md` conventions with a license file, pinned provenance comment, and description of changes. No separate relevant NOTICE file was found in the reviewed source.

### npm-audit-report

[Entry point, lines 12–41](https://github.com/npm/npm-audit-report/blob/2354f8cfe5b8fd46a41de94b802042b37facd2d1/lib/index.js#L12-L41) selects install/detail/json/quiet reporters and returns `{report, exitCode}`. It throws `ENOAUDITDATA` when data is absent and accepts objects exposing `toJSON`. This is a useful precedent for keeping human presentation separate from structured output.

[Install reporter, lines 3–75](https://github.com/npm/npm-audit-report/blob/2354f8cfe5b8fd46a41de94b802042b37facd2d1/lib/reporters/install.js#L3-L75) reads `metadata.vulnerabilities` counts and a package-keyed vulnerability object. It scans `fixAvailable` values to choose advice, prints a zero-result message or count breakdown, then applicable fix/review instructions. The brief report points readers to `npm audit` for details. It does not truncate findings; it omits the individual-finding section entirely. Severity count order follows object insertion order, with low/moderate/high/critical filtering, rather than explicit sorting.

[Detailed reporter, lines 6–85](https://github.com/npm/npm-audit-report/blob/2354f8cfe5b8fd46a41de94b802042b37facd2d1/lib/reporters/detail.js#L6-L85) starts from vulnerabilities whose `via` array contains advisory objects. It traverses package `effects`, retaining a `Set` of object identities to avoid printing the same node twice and to stop cycles. It preserves input iteration order, indents dependencies, prints remediation at roots, and appends the install summary. There is no cap, terminal-width calculation, wrapping, or partial-data warning state. Missing graph targets can throw; valid input is assumed after the entry-point missing-data check.

[Colors, lines 1–22](https://github.com/npm/npm-audit-report/blob/2354f8cfe5b8fd46a41de94b802042b37facd2d1/lib/colors.js#L1-L22) receive Chalk from the caller. This renderer neither detects TTY nor checks NO_COLOR. Its human reporters use text severity labels and no status glyphs. The `unicode` option accepted by the entry point does not change these two reporters.

Reuse judgement: borrow the separate brief/detail views and conditional action text; adapt small pure string-building pieces if needed. A 1:1 port is possible JavaScript-to-TypeScript but unhelpful because the audit graph and remediation semantics are unrelated. There is no generic renderer worth importing wholesale.

[ISC license](https://github.com/npm/npm-audit-report/blob/2354f8cfe5b8fd46a41de94b802042b37facd2d1/LICENSE) names npm, Inc. Copies must retain the copyright and permission notice. Put the notice in the distributed `lib/licenses/` directory and identify any adaptation in its source comment and README entry. No separate NOTICE file was found.

### Snyk CLI TypeScript test output

Scope is the TypeScript open-source/dependency test renderer, not every current Snyk product or its Go wrapper.

[Display dispatcher, lines 27–130](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/test/display-result.ts#L27-L130) formats test metadata, handles `Error` results as prefix plus message, distinguishes zero findings from finding results, and appends a separate unknown-version warning. Zero findings still disclose unidentifiable dependencies. Some next steps are suppressed in CI. This is evidence for preserving coverage limits next to a reassuring result.

[Grouping and ordering, lines 191–240](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/test/format-test-results.ts#L191-L240) groups vulnerabilities by ID, sorts by numeric severity ascending then package name descending, splits upstream binary findings, and picks remediation or legacy renderers. [Severity values](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/snyk-test/common.ts#L72-L92) are low=1 through critical=4, so this path is low-first. Summary placement depends on the renderer: before the body with remediation, after it otherwise. [Group structures, lines 367–420](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/test/format-test-results.ts#L367-L420) use an ID-keyed object holding metadata and a list of occurrences plus fixability/status fields.

[Legacy issue formatter, lines 22–76](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/legacy-format-issue.ts#L22-L76) constructs a heading, description, link, introduction paths, and optional remediation/note fields. [Path cap, lines 131–165](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/legacy-format-issue.ts#L131-L165) hides paths for `none`, shows three normally, or at most 1,000 for `all`, and reports the omitted count. This caps repeated evidence paths, not the number of unique findings. It does not establish an appropriate email-warning cap.

[Remediation formatter, lines 35–120](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/remediation-based-format-issues.ts#L35-L120) builds vulnerability/license lookup maps and sections for upgrades/pins, patches, and unresolved issues. It mutates the unresolved remediation list when pins cover issues. [Its path display, lines 444–468](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/remediation-based-format-issues.ts#L444-L468) shows one path in `some` mode, then the remainder count. In `all` mode it slices at 1,000 but computes the footer as `paths.length - 1`, which overstates the omitted count for more than 1,000 paths. Do not copy this branch unchanged.

[Theme, lines 1–23](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/theme.ts#L1-L23) centralizes fixed Unicode symbols and Chalk colors. It has no non-TTY ASCII fallback. The checked lockfile uses [Chalk 2.4.2](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/package-lock.json#L7918-L7928) and [supports-color 5.5.0](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/package-lock.json#L21290-L21298). The latter's [pinned source](https://github.com/chalk/supports-color/blob/7759fc135b1be07cb7411178d7b1ac33d367fec8/index.js#L7-L52) recognizes color flags and FORCE_COLOR, suppresses color for non-TTY unless forced, and has no NO_COLOR support anywhere in that file. No explicit NO_COLOR check was found in the searched TypeScript CLI/library source. Do not treat Snyk's TS path as a modern NO_COLOR implementation precedent; behavior of its outer wrapper is outside this review.

There is no general terminal-column wrapping in these dependency finding renderers. [Legal instructions, lines 6–18](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/legal-license-instructions.ts#L6-L18) alone use wrap-ansi at a fixed width of 100 plus continuation indentation. Other Snyk product renderers have separate width policies; do not generalize them to this path.

[Command acquisition, lines 170–231](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/cli/commands/test/index.ts#L170-L231) catches per-path failures, keeps them alongside successful results, and separately counts errors and vulnerable projects. [Final rendering, lines 298–340](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/cli/commands/test/index.ts#L298-L340) renders all results, appends a multiple-project summary, and throws an error containing the combined report when any scan failed. It preserves successful findings despite partial failure. Its first-error metadata convention is explicitly described as a hack in source and should not be imported.

Reuse judgement: borrow grouping by stable identity, a headline followed by explanation, explicit hidden-evidence counts, and separate coverage failure messaging. Adapt the tiny bounded-list pattern using Angry Carp's own types if code reuse is desired. Do not copy the full renderer 1:1: it imports product-specific dependency graphs, remediation, analytics, mutable data, legacy JSON handling, and error conventions. TypeScript alone does not make it a drop-in component.

[License](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/LICENSE) names Copyright 2015 Snyk Ltd. and Apache-2.0. No separate relevant NOTICE file was found in the reviewed tracked source outside fixture/package subtrees. For adapted code, retain applicable copyright/license attribution, supply the Apache-2.0 license, mark modifications, and preserve applicable NOTICE content if found for the selected copied material. Follow the existing distributed `lib/licenses/` convention. An independent implementation of presentation ideas should say it follows a precedent, not claim to be an upstream port.

### Limits and transfer to the draft

These are static source observations. No packages were installed and no Snyk network scans or source test suites were run. The draft can cite these pinned functions as precedents. None decides the email label vocabulary, how much advice to show, or whether Flue should share a layout. Their numeric severity models must not be transplanted as email verdict thresholds. Preserve Angry Carp's JSON/model projection and terminal escaping independently of any presentation borrowing.

## Go renderers

Research only, 2026-09-27. Cloned upstream default branches at the commits below into `/tmp/angry-carp-go-renderers.I3fYSm`. Read rendering code and selected callers/dependencies. No upstream programs were built or executed. Findings describe source behavior, not runtime compatibility testing. No product verdict wording or advice policy is chosen here.

### Trivy

Pinned commit `ae561f8cca36b4b11434b0a6d171b39ec1ad871e`.

- [Writer, rendering dispatch, table styles and terminal check](https://github.com/aquasecurity/trivy/blob/ae561f8cca36b4b11434b0a6d171b39ec1ad871e/pkg/report/table/table.go#L37-L213).
- [Summary renderer](https://github.com/aquasecurity/trivy/blob/ae561f8cca36b4b11434b0a6d171b39ec1ad871e/pkg/report/table/summary.go#L119-L337).
- [Vulnerability totals, rows and title truncation](https://github.com/aquasecurity/trivy/blob/ae561f8cca36b4b11434b0a6d171b39ec1ad871e/pkg/report/table/vulnerability.go#L90-L190).

`Writer` owns one byte buffer and specialized renderers. Options carry scanners, severities, output writer, summary/detailed modes, suppression and tree options. Input is `types.Report.Results`; each result has target, class, type and scanner-specific finding arrays. `Write` prints summary first when enabled, then iterates detailed results in input order and dispatches by class. Custom results are excluded from details. Empty non-OS results are skipped. This renderer does not apply a top-N finding cap or independently severity-sort vulnerability rows. It prints every supplied vulnerability in order. Aggregated package results in the summary are split by source path and sorted by target; license groups are likewise sorted by target.

The summary has a row for each target and a column for each enabled scanner. A scanner returns `-1` when inapplicable; this displays as `-`. Actual zero displays as `0`, with a legend distinguishing not scanned from no findings. Detailed vulnerability sections print a target heading and a total with counts per selected severity before the rows. A title falls back to description, then takes the first 12 space-separated parts and adds `...` when there are at least 12. This includes an exact-boundary ellipsis and is not a robust word or display-width algorithm. Package paths become basenames, with a one-time pointer to JSON for full paths.

TTY handling is explicit but platform-specific: only the exact `os.Stdout` writer, a character device, and non-Windows qualify. Headers become bold and lines dim only for that mode. Target headings otherwise use an ASCII `=` underline. Severity remains a word alongside color. The summary uses red for nonzero counts and caps each column at 80; table layout is delegated to `aquasecurity/table`. The inspected renderer does not adapt its own layout to a measured terminal width. `fatih/color` v1.19.0 independently disables its colors for nonempty `NO_COLOR`, `TERM=dumb`, and non-terminal stdout ([source](https://github.com/fatih/color/blob/v1.19.0/color.go#L15-L49)). Trivy also uses `tml` and table styling; do not claim this establishes a comprehensive NO_COLOR guarantee for every formatting path without checking those dependencies.

Partial/error behavior: an empty summary reports why supported files or findings may be absent. Missing package metadata logs warnings; when all package metadata is absent but vulnerabilities exist, the original result is retained. A vulnerability whose path has no matching package logs a warning and is not added to split summary results. `flush` ignores the final writer error and `Write` returns nil. These are limitations, not patterns to copy. No scan-completeness field is rendered here.

Recommendation: borrow the summary-before-details organization and the explicit distinction between unscanned and zero. Do not port the table machinery or title truncation. Email reasons need a different data model and short prose; a Go translation gains little.

License: [Apache-2.0](https://github.com/aquasecurity/trivy/blob/ae561f8cca36b4b11434b0a6d171b39ec1ad871e/LICENSE), with a root [NOTICE](https://github.com/aquasecurity/trivy/blob/ae561f8cca36b4b11434b0a6d171b39ec1ad871e/NOTICE): Trivy; Copyright 2019-2020 Aqua Security Software Ltd.; includes software developed by Aqua Security. Preserve applicable NOTICE material for any source adaptation.

### Grype

Pinned commit `c24afc3a5e23b6961682c27187dc0b5f199dc120`.

- [Complete table presenter](https://github.com/anchore/grype/blob/c24afc3a5e23b6961682c27187dc0b5f199dc120/grype/presenter/table/presenter.go).
- [Sorting strategies](https://github.com/anchore/grype/blob/c24afc3a5e23b6961682c27187dc0b5f199dc120/grype/presenter/models/sort.go#L10-L146).
- [Document construction](https://github.com/anchore/grype/blob/c24afc3a5e23b6961682c27187dc0b5f199dc120/grype/presenter/models/document.go#L13-L90).

`Presenter` takes a `models.Document` with matches and ignored matches, a show-suppressed boolean, and color styles. It projects each match into a `row` with name, installed version, fix, package type, vulnerability ID, severity, EPSS, risk and optional annotation. `Present` prints `No vulnerabilities found` when no visible rows exist, otherwise directly prints the table. There is no opening one-line findings summary in this presenter. The existing repo research claim that all these CLIs put one summary line first is too broad.

Sorting occurs in document construction. Default is risk, followed by severity, EPSS percentile, package attributes and vulnerability ID; package, vulnerability, severity, EPSS and KEV strategies are available. Presenter appends suppressed matches only when requested, annotating suppressed and VEX-suppressed entries. It preserves ordering and deduplicates by the complete rendered row string. It does not cap findings.

The table has left-aligned headers, two spaces of right padding, no border symbols or horizontal rules, and explicitly disables header and row wrapping. Fix-version display targets about 30 characters, deduplicates versions, prioritizes recommended versions, and appends an ellipsis based on aggregate raw version length. This is a soft heuristic, not a strict column-width limit: recommended versions are always included, and versions without prioritization are all included. Borrow disclosure of omitted content, not this algorithm.

Severity stays textual when color is absent. Color uses Lip Gloss. `supportsColor` tests whether rendering an empty colored string produces escape text. With color, known exploited findings get a styled `KEV` annotation; without color they get textual `(kev)`. Recommended fixes get a literal `*` border in non-color mode. The presenter uses the global Lip Gloss renderer, not a renderer bound to its provided output writer. Lip Gloss v1.1.0 delegates profile detection to termenv ([renderer](https://github.com/charmbracelet/lipgloss/blob/v1.1.0/renderer.go#L65-L78)); termenv v0.16.0 checks nonempty NO_COLOR before CLICOLOR_FORCE ([source](https://github.com/muesli/termenv/blob/v0.16.0/termenv.go#L63-L114)). This global-writer design is not a suitable template for a pure library renderer with caller-supplied capabilities.

Errors from writing an empty report, adding rows, and rendering are returned to the caller. Package alerts present in the document are not projected into table rows. This presenter has no generic incomplete-scan state; do not infer scan success from its empty-table message alone.

Recommendation: borrow textual fallback annotations and stable sort tie-breakers. Do not translate this vulnerability-specific table presenter. Its risk and EPSS ordering depends on data Angry Carp does not have and is not evidence for assigning email probabilities.

License: [Apache-2.0](https://github.com/anchore/grype/blob/c24afc3a5e23b6961682c27187dc0b5f199dc120/LICENSE). No project root NOTICE was present in the reviewed checkout.

### osv-scanner

Pinned commit `f0e28d3623dc9e451003c424dde7ac03430a1147`.

- [Output projection and summary](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/internal/output/output_result.go).
- [Table writer](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/internal/output/table.go#L25-L80).
- [Vertical output and truncation](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/internal/output/vertical.go).
- [Empty-result guard](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/internal/reporter/table_reporter.go#L20-L36).
- [Terminal width acquisition](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/cmd/osv-scanner/internal/helper/misc.go#L41-L70).
- [Exit handling](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/cmd/osv-scanner/internal/cmd/run.go#L109-L138).

`BuildResults` constructs a presentation projection separate from raw vulnerability input: `Result -> Ecosystems -> Sources -> Packages`, with `RegularVulns` and `HiddenVulns`, counts by analysis state and severity, and optional image/license data. It sorts ecosystems alphabetically, placing OS ecosystems after project ecosystems. Packages sort by name, installed version and commit; vulnerability groups sort by identifier. Deduplication merges source-package variants by ecosystem/name/version. The projection is too large to port for one email, but separating a presentation model from assessment data is useful.

Both table and vertical output print a summary before findings. The summary counts affected packages, vulnerabilities, severities, ecosystems and available fixes. Table output changes to a package summary layout for OS packages. Vertical output groups ecosystem, source, then package; it prints an ID with a short description, severity and minimum fix version. Descriptions fall back to `(no details available)` and truncate at 80 Unicode code points, preferring a word boundary; container commands truncate at 100. The helper counts code points rather than terminal cells or grapheme clusters and adds `...` at the exact limit. Do not copy it as a Unicode-safe wrapping implementation.

Hidden vulnerabilities appear only with `showAllVulns`. Otherwise a count and `--all-vulns` prompt expose their omission. This hides findings based on domain policy, not a top-N display cap. A proposed Angry Carp `and N more` limit would be an adaptation, not a copied upstream behavior.

Terminal width is zero for explicit output files and when `term.GetSize` fails. A positive width enables rounded box characters and sets allowed row length; otherwise colors are disabled globally and the table library's default style remains. Vertical output disables color for width zero in its reporter, but does not wrap paragraphs to terminal width. Colors are supplied by go-pretty v6.8.3. Its [environment helper](https://github.com/jedib0t/go-pretty/blob/v6.8.3/text/color.go#L25-L42) gives FORCE_COLOR priority and treats NO_COLOR=0 as unset. This differs from the usual nonempty-NO_COLOR convention. Do not copy that precedence accidentally.

Partial/error behavior is useful but incomplete as a template. `No issues found` is emitted only for empty result/license data when the command logger has not errored. Logged errors can lead to a nonzero exit code independently of findings. However, the table and vertical render functions ignore `fmt` write errors and return no error; the reporter returns nil after rendering. An error does not become a dedicated incomplete-results label in the inspected output model. Keep completeness explicit in Angry Carp rather than relying solely on an empty-report guard.

Recommendation: borrow the small presentation projection, summary-before-detail order, short reason descriptions, and explicit hidden-count disclosure. A small adaptation of the hidden-count sentence is reasonable, but not a direct code port. Use a maintained wrapping library rather than translating the truncation helper.

License: [Apache-2.0](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/LICENSE). No project root NOTICE was present in the reviewed checkout.

### Provenance treatment in Angry Carp

`lib/licenses/README.md` already distinguishes independent implementations informed by an upstream idea from translated/adapted code. Follow that distinction. For ideas only, record a pinned source link and state no source was copied. For a source translation/adaptation, retain applicable attribution and license notices, describe the modifications, distribute the license text in `lib/licenses/`, add its provenance entry, and include applicable upstream NOTICE content. Trivy has a root NOTICE; the reviewed Grype and osv-scanner roots do not. Dependency implementations have their own licenses and should not be copied under an application's Apache license by assumption.

None of these Go implementations is a good 1:1 TypeScript copy for this task. Each imports a vulnerability-specific model and Go rendering dependencies. Independent small email-rendering functions can preserve the useful ordering, disclosure and fallback patterns without importing those architectures.

## CLI guidance and maintained libraries

### clig.dev and NO_COLOR

The [CLI Guidelines output section](https://github.com/cli-guidelines/cli-guidelines/blob/697d6a29fc8c93d3981a755c0c7683507ad39c3e/content/_index.md#L529-L695)
recommends readable output, explicit structured formats, restrained decoration,
stream-specific TTY detection and verbose-only technical material. It also
suggests summaries near the end for long output, so it does not mandate our
summary-first proposal. Its [license is CC BY-SA 4.0](https://github.com/cli-guidelines/cli-guidelines/blob/697d6a29fc8c93d3981a755c0c7683507ad39c3e/LICENSE).
Borrow principles and cite them; no prose or implementation is copied.

[NO_COLOR](https://no-color.org/) specifies that a nonempty value disables default
ANSI color, including a value of `0`. It allows per-command/configuration
choices to override the environment. It does not require disabling bold or
other non-color styling. It is a convention, not a renderer, width algorithm,
or accessibility guarantee. Our stricter plain-output proposal for pipes is
local policy. No NO_COLOR sample code is copied.

### Node styleText

The repository requires Node >=24; the inspected local runtime is v24.15.0.
[`styleText`](https://github.com/nodejs/node/blob/848430679556aed0bd073f2bc263331ad84fa119/lib/util.js#L167-L235)
accepts a format and text, optionally a stream and validation flag. It checks
arguments, resolves style names, reopens nested closing codes and returns a
string. It neither wraps nor sanitizes untrusted text. It is synchronous and
needs no locks. The default output stream is stdout.

[Stream color detection](https://github.com/nodejs/node/blob/848430679556aed0bd073f2bc263331ad84fa119/lib/internal/util/colors.js#L18-L24)
and [environment precedence](https://github.com/nodejs/node/blob/848430679556aed0bd073f2bc263331ad84fa119/lib/internal/tty.js#L122-L149)
show FORCE_COLOR taking precedence over NO_COLOR and TTY suppression. In a
local subprocess with piped stdout, normal and NO_COLOR-only output had no
escapes; FORCE_COLOR=1 added ANSI, including when NO_COLOR=1 was also present.
The conflicting case emitted a Node warning to stderr. Therefore a wrapper
must decide the draft's stricter policy before applying styles.

Reuse: call the built-in API, not copy Node's internal implementation. No added
package is required. If source were copied, Node's [license bundle](https://github.com/nodejs/node/blob/848430679556aed0bd073f2bc263331ad84fa119/LICENSE)
and the selected file's attribution would need review; that is unnecessary for
ordinary API use. Context7's current Node 24 documentation was also checked;
this proposal uses basic named colors supported at the repository's Node floor,
not later additions such as hex-color styles.

### Picocolors

The lockfile contains picocolors 1.1.1 transitively; neither `lib` nor `cli`
declares it as a runtime dependency. Its [pinned implementation](https://github.com/alexeyraspopov/picocolors/blob/7249f8c5d4825550f70bc1ea98652639933d3bbd/picocolors.js)
creates small open/close-code functions and repairs nested closing sequences.
`createColors(enabled)` can produce an explicit plain or colored palette.
Automatic support detection reads process globals once and permits color for
CI/Windows/forced cases even without a TTY. Nonempty NO_COLOR blocks that
automatic choice. No width, grouping or partial-result policy exists here.

Reuse: use the maintained package with an explicit boolean if chosen; do not
vendor a near-identical copy merely to turn JavaScript into TypeScript. A direct
runtime dependency would need declaration in the owning workspace. Its
[ISC license](https://github.com/alexeyraspopov/picocolors/blob/7249f8c5d4825550f70bc1ea98652639933d3bbd/LICENSE)
requires retaining its notice in copied source. The project has no reason to
add another color dependency if the built-in API meets the approved policy.

### Wrapping and tables

The lockfile contains wrap-ansi 9.0.2 and string-width 7.2.0/8.2.2 transitively.
The [9.0.2 source](https://github.com/chalk/wrap-ansi/blob/cf1d1e65e9bc23c7e621f23a3418730fb46a17ea/index.js)
uses arrays of rows, word widths, and escape-state tracking; it handles SGR and
OSC hyperlink boundaries, hard/word wrapping and trimming. It measures through
string-width, not UTF-16 length. Its error boundary is not a replacement for
validating positive finite widths in our adapter. It does not sanitize hostile
control sequences. Color capability is not its responsibility.

The current default-branch checkout was also inspected at
[`4e44ec2`](https://github.com/chalk/wrap-ansi/blob/4e44ec236852ac3ca28a554dbc3b5fc396346f1d/index.js),
which reports 10.0.2 and differs substantially from installed 9.0.2. Do not cite
that newer implementation as the installed one or upgrade incidentally.

Reuse: prefer a declared maintained wrapping dependency, with Unicode-width and
control-character tests, over translating a scanner's truncation helper.
[wrap-ansi is MIT](https://github.com/chalk/wrap-ansi/blob/cf1d1e65e9bc23c7e621f23a3418730fb46a17ea/license).
No runtime package additions are made by this research. A future selection must
pin its tested version and dependency notices. ANSI-aware wrapping is not proof
of correct grapheme handling in every terminal.

Chalk 5.6.2 is present under the agent's Pi dependency; it is not an approved
library/CLI runtime import. No cli-table3 package was found in the current
lockfile. ESLint's internal table exists only through development tooling and
counts UTF-16 cells rather than terminal width. The proposed stacked headlines
and sentences need no table package. Do not make standalone `lib`/`cli` depend
on an agent's transitive formatting library.

## Reuse and notices

For every candidate distinguish three actions: use a dependency/API, copy or
adapt source, or independently implement a design idea. Only the second creates
a local upstream-derived implementation. The existing `lib/licenses/` pattern
is suitable for that action: retain attribution, distribute the applicable
license, preserve applicable NOTICE text, mark modifications, and link the exact
source in the copied file. MIT/ISC and Apache sources have different notices;
an Apache application license does not relicense its formatting dependencies.
No license files are added now because no implementation was copied.

A verbatim JavaScript-to-TypeScript port could preserve several small pure
helpers, but none wins over a maintained dependency or a few original lines
using Angry Carp's existing data. The six complete renderers require adaptation;
claiming 1:1 fidelity would conceal changed data, ordering, error and color
semantics. The draft proposes borrowing patterns, not importing their severity
policies or application architectures.
