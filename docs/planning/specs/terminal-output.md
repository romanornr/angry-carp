---
status: implemented
updated: 2026-09-27
---

# Clear terminal output for email analysis

Romano approved the summary wording, advice policy and shared visual style on
2026-09-27. The first implementation uses the three-item caps, ordering, width
and color policy below, as authorized when implementation started. These settings
remain subject to usability review. Detection thresholds, finding classification
and machine-output formats are unchanged.

Read the [source review](../../research/terminal-output-source-review.md) for
pinned implementations, licensing and reuse judgments. The earlier
[verdict-presentation notes](../../research/verdict-presentation.md) motivated
this work; their recommendation to use a verdict is not an approved decision.

## Current boundary

`lib/src/email-analysis/analysis-output.ts` owns `formatAnalysis`,
`formatAssessment`, `formatSavedAssessment`, `assessmentEvidence`,
`analysisForModel` and `assessmentPacket`. These share a module but have different
contracts. `cli/src/analyze.ts` prints deterministic text before saving requested
files. `agent/src/triage-cli.ts` prints the same deterministic text before any
model assessment. The latter formats a validated selection of stored evidence;
it does not accept model-written factual explanations.

Change only human formatting and its CLI options. Preserve:

- `--format json`, `--output`, the full private `--json` export, packet versions,
  the model projection and assessment evidence IDs/text, byte-for-byte for the
  same analysis. Do not shorten `finding.text` to implement this design.
- Detection, routing, quote context, reporting eligibility and lookup budgets.
  A recognized SSO/OAuth flow stays an observation on its own.
- Exit codes and stdout/stderr roles. A concern currently does not make
  `analyze` fail. Input and save failures retain their separate behavior.
- Printing completed analysis before a save or assessment failure. Do not rerun
  DNS/RDAP to recover a presentation or file-write failure.
- Terminal escaping and disclosure limits. Neither mode prints message bodies,
  raw headers, recipient addresses, profile/client identifiers or extracted URL
  paths. Existing reviewed-source disclosures are not expanded.

The implementation keeps `formatAnalysis` as the public entry point, with optional
presentation settings. CLI adapters determine stdout capabilities and pass
plain values such as detail mode, width and color eligibility. Rendering stays
synchronous and free of file/network access. There is no new state store,
background worker, shared cache, lock or renderer class hierarchy. Replace the
old text path and migrate its callers together; do not maintain two competing
human renderers. Model-assessment output shares headings, spacing and typography,
but retains its own content and explicit AI attribution. Evidence selection,
validation and stored text remain unchanged.

## Layout

1. A neutral count such as `3 warning signs found`, followed by a short scope
   statement. With zero concerns and material gaps, lead with `Some checks could
   not finish`. Show limitations near the summary, not only under `--details`.
2. `WARNING SIGNS`: a short headline and one plain explanatory sentence for
   each displayed concern. Initial cap: three recorded findings.
3. `WORTH KNOWING`: observations in a separate list, with a cap of
   three. Avoid burying a contextual sign-in note beneath repeated auth claims.
4. A `WHAT TO DO` line only when warning signs or material incomplete checks
   exist. Completed runs with no concerns receive no advice.
5. A details hint, plus an indication of whether reporting leads exist. Actual
   contacts, registrations, network records and technical coverage codes belong
   in `--details`. A lead is not an accusation or permission to send.

The caps are presentation settings, not measured usability thresholds.
`--details` adds all retained findings and their original text/evidence IDs,
reporting candidates, registrations, network records and coverage records. It
removes presentation caps, not upstream analysis limits. Do not call its output
complete when analysis omitted work.

The ordering is a small, explicit presentation order, stable within each
finding code: identity/domain discrepancies, concealment, active HTML constructs,
reported authentication problems, supplied-source discrepancies. Notes put
recognized sign-in flows first, then authentication claims and remaining
observations. This order is editorial, not a risk score; it never changes
`result.findings` or model evidence numbering. The source renderer's ordinal is
the final tie-breaker. The first implementation uses this order.

Count recorded concerns, not independent attacks or probabilities. Show the
full retained count even when only three are displayed, followed by `and N more
warning signs; use --details`. Apply the same rule separately to notes. If
`finding_limit` or another material omission exists, qualify the count as
recorded findings and show that analysis was limited. Do not silently deduplicate
across evidence IDs or describe repeated occurrences as distinct attack methods.
Any later grouping policy must define its count semantics first.

### Example layout

This example uses the approved neutral count, not a phishing verdict. The
synthetic `assets/demo/demo.eml` supplies the counts; live lookup details are not
part of the snapshot contract.

```text
3 warning signs found
These findings need review. They do not prove phishing. No email link was opened.

WARNING SIGNS
  ! A sign-in address resembles a recipient's address
    The suggested address uses a different, similar-looking domain; we have not
    verified the email's recipient address.
  ! Hidden characters pad the subject
    The subject contains 150 hidden characters, including a run of 150.
  ! A link contains hidden characters
    The link's address section contains 1 invisible character that browsers may
    remove.

WORTH KNOWING
  - A Google link selects a sign-in setup
    The link selects an organisation's sign-in setup. We haven't checked where it leads.

WHAT TO DO
  Open the service independently before signing in.

No supported reporting lead was found in this run.
Use --details for recorded evidence, registrations and check limitations.
```

Do not claim that only Google can discover the destination, that the chosen
setup belongs to an attacker, or that the link actually reached a particular
page. This run did not follow the redirect. A login hint is a suggested identity,
not proof of account access or destination ownership.

### Other states

| Analysis state | Required information, independent of label choice |
| --- | --- |
| No concerns, completed applicable checks | `No warning signs found. This is not a safety verdict.` No advice or green checkmark promising safety. |
| No concerns, material gaps | Lead with `Some checks could not finish`, explain the missing work, retain observations and give an applicable next step. Never present the zero count alone. |
| Concerns and material gaps | Neutral warning count plus `Some checks could not finish`. Keep available evidence visible and give an applicable next step. |
| Input failure | The message could not be analyzed, with the known input reason. No empty success layout or invented findings. |
| Save failure after analysis | Keep the analysis already printed, explain the failed save on stderr, retain exit 4. |
| Model failure after analysis | Keep deterministic results, explain assessment failure using the existing error path. Do not downgrade uncertainty. |

Use routing's material gaps for the prominent incomplete-check notice.
Informational coverage entries, such as a quote-boundary heuristic, must not
automatically turn a completed run into an error. Detailed codes remain
available. A summary sentence such as `Some message content could not be read`
can group related decoding/size gaps; exact IDs and causes remain in details.

## Finding headlines and sentence inputs

The renderer maps codes to headlines and reads structured evidence for counts
or context. It must not parse numbers or claims out of the English `text` field.
Where bounded evidence cannot resolve a fact, use the generic sentence below
and retain the original record under details. Existing codes are strings, so
unknown codes need a visible fallback rather than an exception or silent drop.

| Finding code | Draft headline | One-sentence content and qualification |
| --- | --- | --- |
| `invisible_character_stuffing` | Hidden characters pad the subject/body | Field, count and longest run from the text observation; qualify partial subject recovery. |
| `invisible_ascii_word` | Hidden characters split words | Number of interruption places, not a number of distinct words; exclude soft-hyphen-only splits. |
| `soft_hyphen_word` | Words contain optional line breaks | Soft hyphens can mark normal word wrapping; an observation, not a warning by itself. |
| `invisible_url_authority` | A link contains hidden characters | Count in the host/login-details/port section before processing; do not incorrectly call every occurrence a hostname character. |
| `google_saml_profile_redirect` | A Google link selects a sign-in setup | An SSO profile is present; destination and operator were not checked. No profile value displayed. |
| `microsoft_oauth_authorization` | A Microsoft link requests app access | Mention mailbox/offline access only when the recorded booleans say it was requested; grants and app ownership remain unknown. |
| `login_hint_recipient_lookalike` | A sign-in address resembles a recipient's address | The suggested domain differs but looks similar; recipient headers are unverified. Do not display either full address. |
| `mixed_script_label` | A domain mixes writing systems | The detected combination needs inspection; it does not identify an impersonated brand or prove intent. |
| `image_action_domain_difference` | An image and link use different domains | Their registration domains differ; this alone does not establish deception or provider responsibility. |
| `domain_resemblance` | A domain resembles a reference domain | Name the resemblance method and reference source, with escaped hosts only if needed. Do not turn a directory candidate into a verified brand. |
| `html_script_construct` | The email contains script-related HTML | Distinguish script elements, external script references, JavaScript URLs and possible event handlers; execution was not tested. |
| `script_keyword_indicators` | Script text contains review hints | Listed keywords also occur in comments and quoted strings; they do not prove obfuscation. |
| `css_hiding_declaration` | Styles may hide email content | Inline declarations may be overridden; hidden preview text also occurs in legitimate mail. |
| `reported_authentication` | The email reports an authentication result | Resolve the recorded claim where possible; pass/fail is an unverified header claim, not a fresh check. Never make a pass a safety verdict. |
| `supplied_source_requires_assessment` | A supplied source needs review | Record whether the source supports or disputes the concern and date applicability; authority is not independently verified. |
| Unknown code | Another finding needs review / Another observation was recorded | Select by existing kind, retain the escaped code and full text in details, and include it in counts. |

Kinds come from recorded findings. A quoted or embedded signal that is an
observation stays under notes, with context such as `In quoted content` where
available. A concern's headline must not imply it applies to the current sender
if the underlying evidence says otherwise.

A small local map plus evidence-specific helpers is sufficient. Prefer a total
mapping of known codes with an explicit unknown-code fallback. No finding-code
schema migration is needed for a presentation-only change.

## Terminal capabilities and safe formatting

Default: ASCII `!` for warnings and `-` for notes, with text section
names. Optional Unicode symbols require capability tests; TTY alone does not
prove font support. Color is supplementary, and the same content and ordering
appear when piped or colorless.

Capability policy: no ANSI when stdout is non-TTY, `TERM=dumb`, or a
nonempty `NO_COLOR`/`NODE_DISABLE_COLORS` is present. Do not let a color library's
automatic CI/Windows detection color pipes. `NO_COLOR=0` still disables color;
`NO_COLOR=''` does not. In this implementation, these explicit restrictions win over
`FORCE_COLOR`; adding an explicit color override flag would be a separate
interface choice. This precedence is local policy, not what every library does.

Node 24's `util.styleText` can supply styles without adding a dependency, but its
built-in detection gives `FORCE_COLOR` precedence over `NO_COLOR`. Resolve the
policy in the caller and use only fixed, trusted style names. No raw escape-code
implementation or copy of Node internals is proposed. Picocolors is a reasonable
alternative with an explicit `createColors(enabled)` call, not its process-global
automatic default. The source review records the existing dependency situation.

Wrapping: pass the actual stdout column count, fall back to 80 when absent,
and cap explanatory prose at 100 columns for readability. Subtract indentation
before wrapping. For very narrow terminals reduce indentation; never pass zero
or a negative width to the wrapper. Piped text uses a deterministic width of 80.
Use a maintained width-aware wrapper, not JavaScript string length. Test CJK,
combining characters, emoji, long tokens, and ANSI-free output. A table library
is unnecessary for the proposed vertical layout.

Preserve the current control-character escaping before wrapping and styling.
Escape untrusted text fragments, including newlines, carriage returns, ESC,
C1 controls and format characters, before inserting trusted layout newlines.
Apply only renderer-owned ANSI styling afterward. Passing the finished colored
string through the existing whole-line escape function would escape our own
styles; dropping that escape step would permit terminal injection. This boundary
must be tested explicitly. Never create terminal hyperlinks to email URLs.

## Tests and acceptance criteria

The renderer and CLI tests cover these contracts:

- Literal text snapshots for the synthetic demo email and a no-concerns email.
  Analyze with deterministic DNS/RDAP responses, not live networking. Freeze
  retrieval metadata where present. Do not use private mailbox samples.
- Demo assertions for three recorded concerns and a separate Google SSO note;
  auth pass observations cannot cancel concerns or manufacture a safe label.
- An incomplete-check example with zero concerns, an input failure, and concerns
  plus incomplete checks. These must be distinct from completed zero-concern
  output under the approved neutral wording.
- Caps at 0, 1, 3 and 4 findings/notes; exact `and N more` counts; singular/plural
  text; analysis-level finding limits versus presentation omissions; unknown
  codes and missing referenced evidence. A fallback must remain visible.
- Widths 20, 40, 80 and 120; CJK/combining/emoji examples and long identifiers.
  Verify the final visible widths rather than only snapshotting escape bytes.
- Subprocess pipe tests with no ANSI or animations, and PTY tests for color.
  Exercise empty/nonempty `NO_COLOR`, `NO_COLOR=0`, `TERM=dumb`, and conflicting
  `FORCE_COLOR`. Test stdout and stderr capabilities independently.
- Hostile terminal controls in recorded text and source notes. Verify they cannot
  forge a section, clear a terminal, inject an OSC hyperlink, or hide a warning.
- `--details` shows all retained records and technical coverage while preserving
  the same summary. Compare parsed and serialized machine outputs before/after:
  `assessmentPacket`, `analysisForModel`, `assessmentEvidence`, `--format json`,
  saved assessment JSON and full private JSON must remain unchanged.
- Existing save/assessment-failure and CLI exit-code tests still pass. Formatting
  must not trigger extra lookups or mutate/freeze caller-owned analysis objects.

No renderer code is adopted merely because it is short. Use the pinned sources
below as design citations; copy code only after selecting a specific function,
its dependencies and its license notices in a later implementation review.

## Approved decisions, 2026-09-27

| Decision | Approved behavior | Basis |
| --- | --- | --- |
| Top wording | Use neutral counts: `1 warning sign found` / `N warning signs found`. No “Suspicious” or “Dangerous” level and no percentage. With zero concerns and complete applicable checks, use `No warning signs found. This is not a safety verdict.` With zero concerns and material gaps, lead with `Some checks could not finish`. | Counts describe recorded findings; severity levels would require a separately justified policy and benchmark. Trivy and osv-scanner distinguish missing checks from an empty result. |
| Advice | Show an applicable next step only for warning signs or incomplete checks. For warning signs, advise opening the service independently before signing in. For incomplete checks, explain what needs checking or fixing; do not imply the message is malicious solely because a lookup failed. No advice for a completed zero-concern result. | npm and Snyk use context-dependent next steps. Repeated generic advice is unnecessary for every completed result. |
| Flue assessment | Share typography, headings and spacing with deterministic output, but keep separate content and explicit AI attribution. Preserve the AI's hypothesis, concern/confidence fields, selected evidence IDs/roles and validation rules. Do not present model concern as a deterministic verdict. | Presentation can be shared without changing the underlying evidence contract. |

The first implementation uses three-item caps and the ordering, width and color
settings described above. They are not calibrated thresholds or established
standards. The three product choices above remain unchanged.

## Source links for proposed implementation comments

These are design precedents, not code already adopted. Cite only the pattern a
future function actually uses, and state any meaningful difference.

| Proposed pattern | Pinned source | Reuse judgment |
| --- | --- | --- |
| Separate brief human output from detailed/JSON reports | [npm reporter dispatch](https://github.com/npm/npm-audit-report/blob/2354f8cfe5b8fd46a41de94b802042b37facd2d1/lib/index.js#L12-L41) and [brief report](https://github.com/npm/npm-audit-report/blob/2354f8cfe5b8fd46a41de94b802042b37facd2d1/lib/reporters/install.js#L3-L75) | Borrow the split; do not port its audit graph, fix commands or exit policy. ISC if source is adapted. |
| Group labeled findings and state counts | [ESLint stylish](https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/lib/cli-engine/formatters/stylish.js#L64-L184) | Borrow grouping and explicit counts; our summary position and caps differ. MIT if source is adapted. |
| Headline plus explanation, with omitted evidence disclosed | [Snyk issue formatter](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/legacy-format-issue.ts#L22-L76) and [path limit](https://github.com/snyk/cli/blob/2543307acffce806166a8c6920f8ab78eca29cf5/src/lib/formatters/legacy-format-issue.ts#L131-L165) | Borrow structure; their cap concerns evidence paths, not our finding count. Apache-2.0 if source is adapted. |
| Distinguish no findings from not scanned | [Trivy summary](https://github.com/aquasecurity/trivy/blob/ae561f8cca36b4b11434b0a6d171b39ec1ad871e/pkg/report/table/summary.go#L119-L337) | Borrow the distinction, not numeric sentinel values or table code. Apache-2.0 plus applicable NOTICE if adapted. |
| Preserve meaning without color | [Grype table presenter](https://github.com/anchore/grype/blob/c24afc3a5e23b6961682c27187dc0b5f199dc120/grype/presenter/table/presenter.go) | Borrow textual fallbacks, not risk scoring or global terminal state. Apache-2.0 if adapted. |
| Keep a presentation projection separate and expose omitted findings | [osv-scanner projection](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/internal/output/output_result.go) and [vertical view](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/internal/output/vertical.go) | Borrow the separation and disclosure; do not port its hierarchy or truncation. Apache-2.0 if adapted. |
| Avoid a clean-result shortcut after errors | [osv-scanner empty-result guard](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/internal/reporter/table_reporter.go#L20-L36) | Borrow the safeguard; derive our completeness from structured routing, not logger state. |
| Explicit capabilities and optional technical output | [CLI Guidelines](https://github.com/cli-guidelines/cli-guidelines/blob/697d6a29fc8c93d3981a755c0c7683507ad39c3e/content/_index.md#L529-L695) | Borrow guidance; no CC BY-SA prose copied. |

The [source review](../../research/terminal-output-source-review.md#cli-guidance-and-maintained-libraries)
contains pinned Node, picocolors and wrap-ansi implementation links, local
versions and license details. Use a dependency's public API instead of copying
its color or wrapping internals.

## Implementation notes

The renderer uses `wrap-ansi@10.0.2` through its public API for grapheme-aware
wrapping and Node's `styleText` for headings. No upstream renderer was copied or
translated. The npm brief/detail split informed the layout; wrapping and color
internals remain in their maintained implementations. wrap-ansi normalizes
display text to NFC. Recorded strings and machine exports stay unchanged.

Tests include the synthetic demo, no-concerns and incomplete runs, presentation
caps, retained evidence IDs, Unicode widths, hostile terminal controls, actual
PTY and pipe color behavior, file-save failures and Flue assessment failures.
The GIF is a separate follow-up owned by Claude.
