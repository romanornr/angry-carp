---
status: implemented
updated: 2026-09-27
---

# Clear terminal output for email analysis

The first implementation used neutral counts and generic advice. Romano's later
review rejected the weak warning, sign-in advice and vague Google SSO explanation.
The current design uses an evidence-based warning, preserves investigation
details, and selects styles before composing text.

See the [warning research](../../research/security-warning-redesign.md) and
[source-level engineering review](../../research/warning-engineering-source-review.md)
for the evidence, source links and translation decisions. These supersede the
initial count-only and advice decisions. Browser research informs presentation;
it does not establish the accuracy of our new combination rule.

## Assessment and presentation

| Recorded state | Leading text |
| --- | --- |
| Retained concern from `concealed_google_saml_recipient_lookalike` | `WARNING: Likely phishing` |
| Other concerns | `WARNING: Suspicious email` |
| No concerns, material gaps | `Some checks could not finish` |
| No concerns or material gaps | `No warning signs found. This is not a safety verdict.` |
| Input failure | `The message could not be analyzed.` followed by the known reason |

The new rule requires a recognized Google SAML profile, concealed address
characters and a recipient-lookalike login hint on the same unquoted
current-message link. Its recorded finding contains the classification and
supporting evidence IDs. A count never establishes a verdict. Subject stuffing
is shown prominently when present, but is not required by this narrow rule.
The [analysis contract](../../email-analysis.md) documents its limits.

Missing checks remain prominent even when a likely-phishing pattern is present.
A lookup failure does not create a phishing finding or cancel existing evidence.
A standalone recognized Google or Microsoft authorization flow remains an
observation. Quoted and embedded attacks do not satisfy the new current-message
combination rule.

## Main display

The warning precedes the count. For the named combination, explain that a
disguised Google sign-in link contains a lookalike recipient address and indicates
a likely credential-stealing attempt. State the specific limitation that the
redirect destination was not checked. Do not invent an operator or landing page.

`WHY THIS WAS FLAGGED` shows all retained contributing concerns, each with a
headline and explanation. Concealment appears first, followed by identity and
domain differences, scripts, authentication concerns and supplied-source claims.
Preserve original order within a finding code. `CONTEXT` shows all retained
observations, with recognized sign-in flows first. Explain that the Google link
can lead to a separately configured login page; starting on Google does not
establish who controls that page.

The composite finding supplies the headline and remains in recorded evidence.
It is not counted or displayed as another independent warning sign. Repeated
link occurrences remain recorded, but do not multiply the assessment heading.
Presentation sorting never mutates the finding array or changes evidence IDs.

Actual compared domains appear in domain explanations. An image and an action
in the same content are not necessarily an image wrapped in that action, so do
not imply an enclosing link unless the evidence establishes it. Authentication
claims and full provider attribution appear in the default full output.

In `--summary`, omissions are explicit: `and N more warning signs/notes; omit --summary for full evidence`, with
singular wording when appropriate. A finding-limit gap qualifies the count as
recorded evidence rather than all possible findings. Unknown codes remain
visible. There is no generic `WHAT TO DO` block and no instruction to sign in.

## Full evidence by default

The default output has no display caps and includes:

- Original findings, stable selection IDs and source evidence IDs, including the
  combined finding.
- Reported SPF, DKIM and DMARC claims and their named domains.
- Possible reporting recipients, provider roles, contacts, attribution limits,
  supporting sources and retrieval or review dates.
- Domain registration events and network registration records.
- Exact coverage limitations and failed or skipped lookup information.

Details do not imply unlimited analysis or perform additional network requests.
`--summary` shows at most three warning signs and three context notes, then reports whether reporting leads exist. Neither view sends a
report, opens a message link or claims a DNS provider is necessarily the origin
host. No real recipient address or profile identifier is added to the display.

## Output and evidence boundaries

`formatAnalysis`, `formatAssessment` and `formatSavedAssessment` share the same
terminal rendering path. The AI assessment keeps its own concern, confidence,
hypothesis and selected evidence, clearly labeled as AI. Selection validation
still rejects unknown IDs and unexpected fields.

The new detector adds one ordinary finding per matching occurrence to the
existing schema. It appends after existing findings before the shared retention
limit. JSON, saved packets and model projections carry that record when retained.
No schema version changes. Original finding text and IDs are otherwise preserved;
human-readable paraphrases never overwrite stored evidence. Formatting does not
modify results or trigger new work.

Retain exit codes and stdout/stderr roles. Print completed analysis before a save
or model failure. An output failure must not rerun analysis. Retain private file
creation, overwrite refusal and disclosure limits.

## Terminal rendering

A line is plain text or text with an explicitly supplied trusted style. Delete
wording-based style inference; changing an English sentence must not change its
severity. This follows ESLint's severity-driven styling and Chromium's explicit
presentation inputs without copying their renderer implementations.

Use bold red for the named likely-phishing warning, bold yellow for other
concerns and incomplete checks, cyan for contextual finding headings, and bold
section titles. This is local presentation policy, not proof that red outperforms
yellow. Words retain the meaning in monochrome.

CLI callers supply stdout width and color eligibility. No color in pipes, with
`TERM=dumb`, or with nonempty `NO_COLOR` or `NODE_DISABLE_COLORS`. These restrictions
win over `FORCE_COLOR`; `NO_COLOR=0` disables color, while an empty value does not.
Wrap at stdout width capped at 100; use 80 for pipes or unavailable width. Reduce
indentation for narrow terminals and never supply a nonpositive wrap width.

Escape untrusted controls before wrapping and styling. Use `wrap-ansi@10.0.2`
for grapheme-aware wrapping and Node's `styleText` for styling. wrap-ansi normalizes
display text to NFC; stored evidence remains unchanged. No terminal hyperlinks
to candidate URLs, custom width algorithm, renderer hierarchy, shared cache or
new lock is needed.

## Verification

Use synthetic inputs, with DNS and RDAP mocked. Test the combined pattern,
benign SSO, unrelated-link signals, quotation and embedded-message boundaries,
soft hyphens, authentication passes and repeated occurrences. Verify that the
combined finding is selectable evidence in the packet, preserves prior finding
order, and does not disclose account addresses or profile values.

Retain literal demo and clean-output snapshots, incomplete and failed-input
cases, display caps, full investigation details, hostile terminal strings,
visible Unicode widths, actual PTY and pipe color behavior, file-save failures
and Flue assessment failures. The GIF remains Claude's follow-up.
