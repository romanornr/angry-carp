# Established implementations for the remaining detection gaps

Reviewed 2026-09-27 against Angry Carp `e4ec1a2`. The source review and baseline
results below preceded implementation. The implementation update at the end
records the subsequent changes and remaining limits.

The four questions are soft-hyphen false positives, partial subject decoding,
recipient-header failures, and abuse of trusted sign-in services. No private
messages were accessed, candidate links followed, or Sublime rules reviewed.
Examples below are synthetic. Source snapshots are pinned where code is discussed;
they do not establish what a deployed commercial product detects.

## What the current TypeScript actually does

A local diagnostic passed four synthetic messages through `parseMessage`,
`observeMessage`, `deriveFindings`, and `routeAnalysis`.
The lookup arrays were empty to isolate these local decisions. This was not
an end-to-end network test or a replay of the private phishing message.

| Input | Observed result |
|---|---|
| Plain text `hy\u00ADphen` | `invisible_ascii_word` concern and `assessment_required`. |
| Subject with valid `=?UTF-8?Q?Goog=CD=8Fle?=` followed by `=?x-unknown?Q?broken?=` | No decoded subject retained, `subject_decoding_failed`, and assessment required for incomplete checks. |
| `To: <broken`, otherwise ordinary text | `invalid_address` coverage gap and assessment required for incomplete checks. |
| Google `/accounts/samlredirect?sso_profile=synthetic-example`, without concealment or a lookalike | `google_saml_profile_redirect` observation and `no_concerns_detected` in this isolated run. |

The relevant code is [subject and address parsing](../../lib/src/email-analysis/parse-message.ts),
[observations](../../lib/src/email-analysis/observations.ts),
[finding policy](../../lib/src/email-analysis/findings.ts), and
[routing](../../lib/src/email-analysis/routing.ts).

These results support the reported gaps, with two qualifications. Routing to
assessment is not a phishing verdict, and the CLI itself does not call a model.
A decoding error preserves the need for assessment, but that does not guarantee
that later assessment catches the attack.

## Soft hyphens need a policy change, not a replacement Unicode engine

Unicode defines U+00AD as an optional break inside a word. Its legitimate
position is therefore the same position that Angry Carp's interruption rule
flags. [Unicode UAX #14, soft hyphen](https://unicode.org/reports/tr14/#SoftHyphen)

Rspamd supplies several useful precedents:

- [`rspamd_normalise_unicode_inplace`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/cxx/utf8_util.cxx#L174-L259)
  removes selected characters, including U+00AD, while returning separate
  normalization, removal, and error flags. It deliberately excludes ZWJ from
  that removal set. This is normalization policy, not a verdict on each character.
- [`chartable_word_result` and word inspection](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/plugins/chartable.cxx#L330-L526)
  retain per-word badness and script/spoof flags. The
  [part-level code](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/plugins/chartable.cxx#L578-L651)
  averages word scores before applying its threshold. That threshold is not
  a calibrated threshold for Angry Carp's character counts.
- [`HTML_VISIBLE_CHECKS`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/rules/html.lua#L182-L230)
  excludes U+00AD and other preview-padding characters when counting meaningful
  hidden HTML content. It uses a cached regexp and caps that count at 500.
  This does not justify ignoring the same characters in plain-text stuffing.

The normalization routine works on bounded UTF-8 buffers and an ICU UnicodeSet.
It asserts successful normalizer initialization, checks later ICU status, and
returns error flags for normalization or buffer-writing failures. Its lazily
filled set is frozen for reuse. No explicit lock surrounds that initialization
in the inspected function; this review does not establish Rspamd's thread-level
initialization guarantees. A pure TypeScript counter needs neither that shared
mutable set nor a lock.

ICU's name `USPOOF_INVISIBLE` can be misleading here. Its
[`checkImpl` branch](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/icu4c/source/i18n/uspoof.cpp#L616-L658)
checks repeated identical nonspacing marks after NFD normalization. It tracks
the first mark, then a set, resets on a non-mark, and stops on a duplicate.
ICU status carries normalization failures. A local TypeScript implementation
using NFD, Unicode properties, and a `Set` is feasible, but it would detect a
different condition. U+00AD is a format character. Replacing our counter with
this algorithm would lose stuffing coverage.

**Proposed change:** retain all raw counts. Distinguish interruptions consisting
only of soft hyphens from other interruptions in the existing scan. Measure
legitimate examples before changing the review threshold. An isolated soft
hyphen could remain an observation, while dense stuffing or mixed U+00AD/U+034F
runs still request review. This is a local policy proposal, not a copied upstream
algorithm or an empirically established threshold. No private-mail calibration
was performed for this research.

## Partial subjects should retain text and decoding defects

CPython's email parser is the clearest design precedent. Its
[`get_unstructured` and `get_encoded_word`](https://github.com/python/cpython/blob/ebf955df7a89ed0c7968f79faec1de49f61ed7cb/Lib/email/_header_value_parser.py#L1058-L1172)
build a token tree with text and defects. Malformed encoded words can fall back
to literal text, and the scan advances rather than retrying the same bad token.
[`_encoded_words.decode`](https://github.com/python/cpython/blob/ebf955df7a89ed0c7968f79faec1de49f61ed7cb/Lib/email/_encoded_words.py#L90-L176)
separates transfer decoding, charset conversion, and defects. Unknown charsets
do not erase every other word. State belongs to the call's token tree, with
no I/O or locking. A full translation would also need Python codec and
surrogate-escape semantics. The useful part to adopt is the contract, not its
whole grammar implementation.

Rspamd's
[`rspamd_mime_header_decode`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/mime_headers.c#L632-L873)
uses five states, a `GString`, byte buffers, input pointers, and current/previous
charsets. Compatible adjacent encoded words share a buffer before conversion.
On transfer-decoding failure it restores the buffer's previous length and
continues. Literal invalid UTF-8 is replaced and marked. Temporary buffers are
freed, and output belongs to the task memory pool. There are no locks in this
decoder. Copying its native buffer management into TypeScript adds no value,
and silently discarded bad tokens would still need explicit defect accounting.

Go's shorter
[`WordDecoder.DecodeHeader`](https://github.com/golang/go/blob/56ebf80e57db9f61981fc0636fc6419dc6f68eda/src/mime/encodedword.go#L228-L308)
uses a string builder, an input cursor, and a `betweenWords` flag. It advances
past malformed encoded words, but a charset-conversion error returns an empty
string and an error. A faithful port would preserve one of the failures we
want to remove. Its builder is local; a supplied charset-reader callback owns
any additional behavior.

Angry Carp already depends on
[`libmime.decodeWords` and `decodeWord`](https://github.com/nodemailer/libmime/blob/75c3f3e9ac7303dd8def5c79bb4e4f823225943b/lib/libmime.js#L245-L382).
The inspected source matches the installed implementation. It joins adjacent
encoded words, handles inter-word whitespace, decodes bytes, and converts
charsets. It is permissive and does not report defects. Our validation wraps
the whole subject in one failure boundary before that recovery runs.

**Proposed change:** keep libmime and separate defect collection from retention
of readable text. Unknown-charset guesses must remain distinct from verified
decoding. Preserve boundaries around unrecoverable spans so their neighbors
cannot become an invented invisible run or word interruption. Do not label
partial counts as exact counts for the whole subject.

Adjacent encoded words need particular care: libmime supports byte sequences
split across compatible words. Independently decoding each word can break that
behavior. Keep the current input limits and test valid words around bad words,
unknown charsets, invalid raw UTF-8, Base64 errors, quoted-printable errors,
and incomplete encoded-word markers. A second RFC2047 parser is not justified.

## Recipient failures belong to the comparison that needs them

CPython's
[`get_address_list`](https://github.com/python/cpython/blob/ebf955df7a89ed0c7968f79faec1de49f61ed7cb/Lib/email/_header_value_parser.py#L2008-L2062)
recovers at address boundaries, retains invalid-mailbox tokens, and distinguishes
valid mailboxes from all mailboxes. That preserves evidence without turning
unreadable text into a trusted identity. It does not decide whether an email
requires phishing review.

Our installed
[`email-addresses`](https://github.com/jackbearheart/email-addresses/blob/35e28805503ed71899a4bea09bde41cb86380e43/lib/email-addresses.js#L962-L995)
already returns parsed mailbox/group records using per-call parser state.
Its `partial` option can accept an initial parse without consuming the whole
input. Enabling that option alone would hide missing recipients rather than
provide CPython-style defect accounting.

`readAddresses` already has parsed, unparsed, and null-reverse-path variants.
It parses each field independently. The problem is downstream: the observation
loop emits a generic `invalid_address` gap before distinguishing sender fields
from recipient fields. The router treats that gap as material.

**Proposed change:** retain the current parser and valid identities. Record the
failed recipient comparison separately from sender parsing. If there is no
applicable `login_hint` comparison, an unreadable recipient should not imply
that unrelated checks failed. If a relevant hint cannot be compared, expose
that unavailable result explicitly and decide its routing policy deliberately.
Do not globally ignore `invalid_address`, since it also covers sender failures.
Missing recipient context must not suppress sign-in-link recognition.

These changes use existing per-message arrays and maps. There is no persistent
state, retry loop, or shared mutation to lock. Repeating the same deterministic
parse will not repair its input.

## Microsoft has a directly relevant trusted-link email detector

Microsoft Sentinel publishes
[`Potential OAuth phishing email delivered into Inbox`](https://github.com/Azure/Azure-Sentinel/blob/f6cc4352c34b84d781735967808cfc953376e7f2/Solutions/Microsoft%20Defender%20XDR/Hunting%20Queries/Email%20and%20Collaboration%20Queries/Custom%20Detections/Potential%20OAuth%20phishing%20email%20delivered%20into%20Inbox.yaml#L1-L23).
It explicitly treats these URLs as potentially concerning rather than directly
malicious. Its control flow is small:

1. Define `LoginCom`, `LoginUs`, and a six-element `ConsentUrls` array for the
   two Microsoft hosts and `common`, `consumers`, and `organizations` OAuth paths.
2. Filter `EmailUrlInfo` using `Url has_any (ConsentUrls)`.
3. Join `EmailEvents` using `NetworkMessageId`.
4. Keep inbound messages whose latest delivery action is `Delivered`.

The rule has no URL parser, scope classifier, client-ownership check, redirect
walk, or `UrlChain` inspection. It also defines no parser errors, retries,
per-message limits, locks, or severity. Ingestion and query execution belong to
Defender and Kusto. The deployment supplies the custom-detection schedule.
This is a concrete precedent for reviewing an authorization link even when its
host is genuine; it does not establish maliciousness or cover Google's SAML flow.

Two details make a literal TypeScript copy unattractive:

- Kusto [`has_any`](https://learn.microsoft.com/en-us/kusto/query/has-any-operator)
  uses case-insensitive term matching. It is not JavaScript `startsWith`,
  `includes`, or exact parsed host/path equality.
- The default [`innerunique` join](https://learn.microsoft.com/en-us/kusto/query/join-innerunique)
  deduplicates left rows by the join key. Multiple matching links in one message
  can lose URL-level evidence, and unmatched messages disappear.

A TypeScript recognizer using parsed host and path fields and preserving every
bounded occurrence would be an adaptation. Recreating a table query engine
would not improve single-message analysis. No live Defender tenant was queried,
and no Kusto execution equivalence was tested.

### Stronger detections require evidence outside an email

Microsoft's
[`EndUserConsentMailboxOfflineAccess`](https://github.com/Azure/Azure-Sentinel/blob/f6cc4352c34b84d781735967808cfc953376e7f2/Solutions/Microsoft%20Entra%20ID/Analytic%20Rules/EndUserConsentMailboxOfflineAccess.yaml#L31-L77)
reads actual consent audit events. It finds modified properties by name, parses
granted scopes, and requires `offline_access` plus selected mailbox permissions.
Cheap term filters select candidates; exact `set_has_element` checks decide
scope membership. This prevents confusing `Mail.ReadBasic` with `Mail.Read`.
Optional user-agent enrichment uses a property bag and preserves rows when
additional details are absent. That is a useful partial-evidence pattern.
The query contains no explicit exception handler for malformed grant text.
Daily execution and alert storage belong to Sentinel.

The set-membership operation is easy to express with `Set<string>`, but a URL's
requested scopes are not proof of granted permissions. Absence of visible scopes
also does not establish a harmless application.

Elastic's
[`illicit consent` rule](https://github.com/elastic/detection-rules/blob/2613eb72594141abf06175b71f1f59367735747c/rules/integrations/azure/initial_access_entra_id_illicit_consent_grant_via_registered_application.toml#L88-L124)
aggregates successful audit events by user and app over historical windows.
Its mailbox
[`permission delegation` rule](https://github.com/elastic/detection-rules/blob/2613eb72594141abf06175b71f1f59367735747c/rules/integrations/o365/persistence_exchange_suspicious_mailbox_permission_delegation.toml#L95-L113)
matches Exchange permission-changing operations, with
[`new_terms` history keyed by actor](https://github.com/elastic/detection-rules/blob/2613eb72594141abf06175b71f1f59367735747c/rules/integrations/o365/persistence_exchange_suspicious_mailbox_permission_delegation.toml#L158-L163).
Neither is an offline detector for deceptive text in a Gmail invitation.
Their history, scheduling, and suppression belong to the SIEM. Local locks
cannot supply missing tenant telemetry. The consent rule also demonstrates why
source review matters: its prose describes suppression by app and user, but its
actual suppression configuration groups only by user.

### Rspamd resolves redirects, with a different operating model

Rspamd's
[`url_redirector.lua`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/plugins/lua/url_redirector.lua)
selects URLs, then runs `resolve_cached`, `step`, and `http_walk`.
It uses chain arrays, a visited-URL set, and Redis entries keyed by URL hashes.
Workers reserve work with `SET ... EX ... NX`; a `processing` marker expires
after the timeout plus one second. Cache contention can leave a partial result
for the current scan. Network errors terminate the walk with the known chain.
Synchronous HTTP scheduling failure has its own termination path.

Limits include selected URLs, network hops, cached-chain length, response size,
and timeouts. Local-network requests are forbidden by default. HTTP HEAD is
used unless a configured map selects GET. These locks address concurrent
network resolution across workers. They do not belong in an offline recognizer.
A direct port would also conflict with Angry Carp's rule against visiting
candidate URLs. This module is an engineering reference, not a proposed dependency.

### The Google-specific uncertainty remains

Google's [SSO configuration documentation](https://knowledge.workspace.google.com/admin/apps/setting-up-sso)
distinguishes the profile from its configured IdP sign-in URL. A profile selector
does not reveal that URL or its operator locally. A `login_hint` address is not
proof of who owns the profile or where the redirect goes.

No dedicated Google `samlredirect` abuse detector or Gmail notification-field
injection detector was found in the inspected sources. That is a bounded search
result, not a claim that every vendor misses them. OAuth consent, SAML sign-in,
and mailbox delegation need different evidence even though all can involve
legitimate service hosts.

## What is worth copying or translating

| Source | 1:1 TypeScript translation? | Decision for this work |
|---|---|---|
| Existing libmime and email-addresses | No translation needed; already JavaScript dependencies. | Reuse them and fix how their results are retained and routed. |
| CPython email parser | Possible only with substantial grammar and codec support. | Adopt recovered text plus defects; do not port the parser. |
| Rspamd header decoder | Possible, but imports native buffer and charset machinery and unsuitable token-loss behavior. | Borrow local recovery and adjacent-word handling principles. |
| Go `DecodeHeader` | Relatively small, but charset failure still erases output. | Not a solution to our required contract. |
| Rspamd normalization and chartable | Needs ICU and native text-model adaptations. | Keep counting separate from score policy; do not copy its thresholds. |
| ICU repeated-mark check | A narrow translation is feasible. | Different problem; do not add it to fix soft hyphens. |
| Microsoft OAuth email query | Equivalent execution requires Kusto matching, joins, and telemetry. | Adapt endpoint recognition into the existing link inspector. |
| Microsoft granted-scope membership | The small set-membership idea translates directly. | Keep requested scopes distinct from audit-confirmed grants. |
| Elastic audit detections | Cannot reproduce their evidence from one email. | Learn from the design; do not copy the rules into this library. |
| Rspamd redirect walker | Requires network effects, Redis, and worker coordination. | Outside the offline recognition scope. |

Relevant license sources:

- [Microsoft Sentinel MIT](https://github.com/Azure/Azure-Sentinel/blob/f6cc4352c34b84d781735967808cfc953376e7f2/LICENSE),
  [libmime MIT](https://github.com/nodemailer/libmime/blob/75c3f3e9ac7303dd8def5c79bb4e4f823225943b/LICENSE), and
  [email-addresses MIT](https://github.com/jackbearheart/email-addresses/blob/35e28805503ed71899a4bea09bde41cb86380e43/LICENSE).
  Retain applicable copyright and permission notices for copied code.
- Rspamd's inspected source files carry Apache-2.0 headers. The repository already
  keeps an [Rspamd notice](../../lib/licenses/rspamd-Apache-2.0.md). Any new port
  needs its applicable source attribution and modification record, plus any
  applicable upstream NOTICE material.
- [CPython license](https://github.com/python/cpython/blob/ebf955df7a89ed0c7968f79faec1de49f61ed7cb/LICENSE),
  [Go BSD license](https://github.com/golang/go/blob/56ebf80e57db9f61981fc0636fc6419dc6f68eda/LICENSE), and
  [ICU license](https://github.com/unicode-org/icu/blob/43799caf7b5abcd4865397108ba90b444102567e/LICENSE)
  have their own notice requirements if code is adapted.
- [Elastic License 2.0](https://github.com/elastic/detection-rules/blob/2613eb72594141abf06175b71f1f59367735747c/LICENSE.txt)
  has usage restrictions. Treat it as a source-available reference, not an
  interchangeable permissive-code source.

A translation can still be copied or adapted code. A GitHub comment alone does
not replace a required license notice. No upstream code was copied into the
runtime in this research. File-specific notices must be checked again against
the exact code selected before a future port.

## Recommended implementation order

1. **Preserve partial subject evidence and scope recipient failures.** Keep the
   existing parsers. These are bounded corrections to error handling, with
   synthetic regressions that do not require mailbox access.
2. **Extend trusted-service recognition and decide its review policy.** Keep it
   in `lib/src/link-inspection/inspect-sign-in-link.ts`, separate from email
   routing. Start with the already recognized Google SAML profile route and
   the Microsoft OAuth endpoints supported by the cited precedent. Do not
   silently claim general OAuth or SSO coverage.
3. **Calibrate soft-hyphen routing.** Preserve counts now. Use an authorized
   legitimate corpus before choosing an exception or threshold. Report the
   corpus limitations alongside any false-positive estimate.

For the second step, the unresolved product decision is how much review to
request for an otherwise ordinary trusted-service link. A narrow policy can
request review for a recognized profile-selecting link in unmarked message
content even without Unicode or resemblance findings. That would close the
demonstrated routing gap, but legitimate SSO messages would also need review.
Calling the link phishing is not justified. Expected profiles supplied by the
operator could later reduce unnecessary reviews; a blanket trusted-host
exception would recreate the original gap. There is no measured false-positive
rate for this proposed policy.

The recognizer should retain service and mechanism, bounded parameter evidence,
and explicit unknowns. Reuse the existing URL parser and limits. Exact host and
path matching, parameter multiplicity, missing values, unsupported services,
and private-output handling need defined outcomes. An absent recipient must
not prevent recognition. Full profile IDs, client IDs, addresses, and action
tokens should remain private; the public finding can cite an evidence ID.

The implementation should remain local and deterministic, with no mutable
cross-message cache or lock. The same input and configuration should produce
the same observations. Keep email quotation and embedded-message policy in
the caller, so the link inspector stays usable for other message sources.

Use the existing descriptive filenames. If future code actually ports a named
upstream algorithm, preserve that name, cite its pinned source beside the
adapted code, and describe meaningful changes. A parser-based adaptation of
Microsoft's query should not be named as if it were a faithful Kusto port.

## Acceptance cases before changing behavior

- A malformed word before or after a valid concealed subject retains the valid
  evidence and the decoding defect. Unknown spans do not join neighboring runs.
- Valid adjacent encoded words, including split multibyte sequences, keep their
  current decoding behavior. Input and decoding limits remain enforced.
- A bad recipient field does not erase another valid recipient or suppress
  link recognition. Sender parse failures remain visible. Relevant unavailable
  recipient comparisons differ from inapplicable comparisons.
- One legitimate soft hyphen, repeated soft hyphens, mixed invisible runs,
  non-Latin joiners, and HTML preview padding exercise separate policy choices.
- Recognized SAML and OAuth links without Unicode tricks exercise the chosen
  review policy. Ordinary company SSO remains described as uncertain, not malicious.
- Lookalike hosts, userinfo, wrong paths, repeated or empty parameters, reordered
  parameters, oversized values, and multiple matching links cannot bypass bounds
  or lose occurrence evidence silently.
- Requested `Mail.ReadBasic` does not become `Mail.Read`; requested access does
  not become granted access. Missing scope data does not establish safety.
- Findings and public projections do not disclose recipient addresses, profile
  identifiers, client IDs, or action tokens. Recognition performs no URL fetches.

This note complements the [original case gaps](delegation-phishing-workflow-gaps.md)
and [Unicode implementation research](invisible-unicode-detection-engineering.md).
The synthetic diagnostic confirmed current behavior; these proposed changes
have not yet been implemented or evaluated against a legitimate-mail corpus.

## Implementation update, 2026-09-27

The authorized increment implements the useful pieces without replacing the
MIME parser, adding a query engine, or following message links:

- Subject decoding retains readable content and substitutes U+FFFD boundaries
  for definitely invalid or unsupported encoded words. Compatible adjacent
  words still pass together to libmime. Coverage gaps remain, and findings
  describe recovered counts as incomplete.
- Recipient parse failures are informational until a relevant mailbox-hint
  comparison lacks complete inputs. Sender parsing remains material. Existing
  valid recipients still participate when another recipient field is unreadable.
- Soft-hyphen-only word interruptions remain observations. Raw counts, stuffing
  thresholds, and concerns for mixed invisible runs remain. This exception
  follows U+00AD's defined purpose, not a corpus-derived false-positive threshold.
- Google profile-selecting SAML links and the supported Microsoft OAuth
  authorization endpoints are observations on their own, following the operator
  decision below. Separate concealment and lookalike concerns still request review. The generic inspector returns a `signIn`
  variant instead of keeping a Google-only boolean alongside new flags.
- Scope evidence uses exact membership, counts omitted values, and distinguishes
  requested permissions from grants. Findings expose no profile, client, or
  recipient values. Authorization recognition alone creates no reporting lead.

Upstream code was inspected in actual temporary Git checkouts:

| Checkout | Commit | Use |
|---|---|---|
| `/tmp/ac-rspamd-research` | `763b21fbd5691ffca33cadd4de5c4394910d6a03` | Existing clean checkout, recovery and scoring reference. |
| `/tmp/angry-carp-cpython-v3.14.0` | `ebf955df7a89ed0c7968f79faec1de49f61ed7cb` | Sparse email parser and test checkout, value-plus-defects design reference. |
| `/tmp/angry-carp-libmime-research` | `75c3f3e9ac7303dd8def5c79bb4e4f823225943b` | Existing dependency behavior, including adjacent-word decoding. |
| `/tmp/angry-carp-sentinel-research` | `f6cc4352c34b84d781735967808cfc953376e7f2` | Sparse checkout of both cited rules and MIT license. |

Only the Microsoft endpoint selection and scope-membership ideas were adapted
into the runtime in this increment. Its full MIT notice accompanies the code.
The adaptation uses parsed URLs and per-occurrence evidence instead of Kusto
term matching and joins. CPython and Rspamd supplied design precedents, not code
ports. No new dependency, shared state, lock, or persistent cache was added.

Synthetic regressions cover the four former failures, partial-decoding
boundaries, split multibyte encoded words, raw invalid UTF-8, scope matching,
duplicate selectors, resource limits, privacy, and repeatable results. Network
fixtures reject requests outside lookup services. No real-mail calibration or
live tenant audit evaluation was performed. Normal company login messages do not request review solely for these endpoints, and no general SSO or delegation-injection detector is
claimed. See [the current analysis contract](../email-analysis.md#unicode-concealment-and-sign-in-links).

## Operator decision, 2026-09-27

SSO and OAuth recognition remains a note on its own. This supersedes the
standalone review policy proposed and initially implemented above. Hidden
characters, recipient lookalikes and other concerns retain their own assessment
rules. Recognizing a legitimate endpoint does not prove that its selected setup
is safe, but recognition alone is insufficient to flag ordinary sign-in mail.

## Design and migration check, 2026-09-27

The follow-up checked the implementation against the redesign, caller-migration
and subtraction principles. Link inspection records what the URL contains;
`findings.ts` assigns concern or observation; `routing.ts` decides whether
assessment is needed. Changing the review policy required no new inspector
flags, schema fields, wrappers or parallel APIs.

Rspamd provides a related separation between detection and scoring. Its
[HTML callback inserts named results](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/rules/html.lua#L186-L318),
while [virtual symbol registrations assign scores](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/rules/html.lua#L320-L345).
That is a design precedent, not evidence that Rspamd uses our SSO policy.
Copying those callbacks directly would require its task, HTML and symbol APIs;
the existing inspector/findings/routing separation already serves our purpose.

The Microsoft query was re-read from the pinned local checkout. Its host and
path families informed our recognizer, but its Kusto term matching and message
joins are not equivalent to parsed URL matching. The existing code comment
links to the source and license. Our implementation remains an adaptation,
not a 1:1 translation. Treating recognized links as notes is the operator's
policy decision; the upstream query can trigger a custom detection instead.

The file-access migration needs no upstream algorithm. Both implementations
moved under `node/`, their imports and export targets moved with them, and the
old source files and temporary import exceptions were removed. The existing
`brands/local` package export now points directly to the new file; there is no
compatibility wrapper or duplicate implementation. Adjacent-test exceptions
remain for these existing helpers, as previously approved.
