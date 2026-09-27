# Analyze an original email

The analyzer reads complete message bytes, runs bounded checks, and returns structured observations, findings, reporting candidates and coverage. It does not need Flue, a login or a model. The CLI permits DNS and RDAP by default; `--offline` switches them off. Candidate websites and email resources are never fetched.

The library accepts message bytes directly. `.eml` is the CLI's current file convention, not a required library storage format. A future connector can pass original bytes to `analyzeEmail` without writing a file or exposing those bytes to a model. Parsed connector fields and snippets need a separate partial-evidence contract; reconstructing them does not restore the original or its provenance. Connector adapters and stdin input are not implemented by this increment.

## Run without a model

From the repository root, with Node.js 24 and the workspaces installed. Relative paths in the standalone commands start at the repository root:

```sh
npm --silent run analyze -- evidence/emails/example.eml
```

The terminal shows full evidence followed by the plain-language explanation. Domain comparisons name the actual hosts. The default output includes original finding text, authentication claims, possible reporting recipients and contacts, registration dates, network records and exact coverage. Use `--summary` for a shorter view. Neither view prints the email body, raw headers or attachment contents. No output file is created by default.

To retain the complete **private** result:

```sh
npm --silent run analyze -- evidence/emails/example.eml --json evidence/emails/example.analysis.json
```

The output includes decoded bodies, original header values, full extracted references and attachment metadata. The CLI creates it with mode `0600` and refuses an existing output path. Keep private output under the ignored `evidence/` directory. File permissions do not restrict other processes running as the same user. Original bytes remain in your input file and are not duplicated in JSON.

For an existing agent, use the installed `angry-carp analyze ... --format json` entry point. It prints a reduced assessment packet with a version, selected analysis and evidence IDs. `--output` optionally saves that packet. `--json` still means the full private export above. The offline `angry-carp assess` command validates the host's conclusion and renders selected records without repeating lookups. See [setup and the host workflow](../cli/README.md#use-an-existing-agent) and [ADR 0018](adr/0018-distribute-cli-agent-entry.md).

## Route an AI assessment

After [signing in](../agent/README.md#sign-in-and-disconnect), supply a separate reviewed text file:

```sh
npm --silent --prefix agent run triage -- ../evidence/emails/example.eml --reviewed-text ../evidence/emails/example.prepared.txt
```

Review the text for addresses, secrets, tracking parameters and unrelated personal information before running this command. The Flue command resolves relative paths from `agent/`. It sends that text unchanged, plus selected analysis fields. The text-to-original association is your assertion; it is not independently verified. Original MIME bytes, raw headers, unreviewed bodies, attachment contents, filenames and extracted URL paths do not enter the automatic projection.

The projection includes findings, bounded host observations, comparisons, directory matches, domain-registration chronology and check outcomes. Reporting candidates, channel references, IP network records and raw DNS answers are excluded. The complete result keeps them; the deterministic display presents provider roles, contact conditions, sources and network registrations. Failed IP lookups still appear in assessment coverage. Hostnames can themselves contain identifiers, so reduced disclosure is not anonymization. At most 64 valid host observations retain one representative per role, then fill by analyzer priority. Coverage is capped at 64 entries with omitted counts. Skipped lookup plans become reason/count summaries; completed lookup details retain their own small execution budgets. Flue stores the submitted projection and reviewed text in its conversation database.

The public `analysisForModel` export selects evidence for deception assessment, not report preparation. Reuse does not establish that the selected fields are appropriate for every recipient. The private host array retains occurrence order; only selection uses priority order. Source IDs and MIME ownership remain attached. `hostsOmitted.invalid` and `hostsOmitted.budget` distinguish validation exclusions from the disclosure cap. Routing gaps are capped at 32 with an omitted count. Reviewed text and source notes are not rewritten and may still contain provider information. [ADR 0014](adr/0014-keep-provider-routing-outside-ai-assessment.md) records this task boundary.

The result's `routing` controls inference. `no_concerns_detected` returns without opening authentication, creating a conversation or calling AI. `assessment_required` names detected concerns or incomplete checks and retains remaining gaps. Flue automatically calls the model for that branch when reviewed text is supplied. Without reviewed text, it prints the deterministic result and exits with code 2 requesting the approved input; it never substitutes the original. An unanalyzable original can also fall back to reviewed text, with the input failure retained and exit code 1 preserved. The failure projection includes only its kind and sanitized reason. Cancellation and invalid source notes stop the command instead.

Authentication passes, ordinary registrar contacts, and intentionally inapplicable work do not trigger AI. Domain resemblance, image/action registration differences and authentication failure claims do, as concerns for interpretation rather than phishing verdicts. Supplied disputed or uncertain source claims also require assessment. Unparsed identities, omitted content, exhausted important lookups and unrecognized coverage gaps remain material. Passive-image lookup failures are supplementary; missing content that could conceal actions is not. Quoted and embedded hosts excluded from current-message lookups are material gaps and require assessment, including forwarded phishing samples. Known quote heuristics and missing optional comparison references remain disclosed limits. This policy has not been calibrated against a representative corpus and can miss phishing, especially deceptive prose without a recognized indicator.

The terminal prints deterministic findings before optional JSON export or AI assessment, so failures in either step do not hide the analysis. Both commands accept an optional `--json <unused-output-path>`. The AI selects concern, confidence, a hypothesis and up to eight evidence IDs. The CLI displays the stored records for those IDs, never model-authored factual prose. Missing, malformed or unknown selections fail visibly without discarding the deterministic result. The model may still choose a wrong conclusion or omit relevant records. [ADR 0016](adr/0016-render-recorded-assessment-evidence.md) defines this output contract. The model's remaining follow-up tool compares two explicitly supplied texts with Winnowing. Routine DNS, RDAP, directory, domain comparisons and channel selection now run in the analyzer; their former Flue bindings are removed. The standalone HTML extractor remains available for inspecting a supplied HTML fragment. The old triage `--html` option is retired.

## Call the library

```ts
import { analyzeEmail } from '@angry-carp/checks/email-analysis';
import { loadBrandDirectory } from '@angry-carp/checks/brands/local';

const directory = await loadBrandDirectory();
const result = await analyzeEmail(messageBytes, {
	directory,
	network: { dns: true, rdap: true, ipRdap: true },
	referenceDomains: [],
	sourceNotes: [],
	signal: abortController.signal,
});
```

Load the directory once in the trusted caller and reuse it. Input is a `Uint8Array`, not a path. A future Gmail connector can supply decoded `messages.get(format=RAW)` bytes without first saving an `.eml`. Connector acquisition and batch scheduling are not implemented.

`input_failure` means the input could not be analyzed. `analyzed` means a result exists, including partial and failed checks. Neither means safe or malicious. The source records its byte length and SHA-256; oversized input has no computed digest. Acquisition provenance remains caller-supplied and unverified.

The result retains MIME part IDs, separate embedded-message IDs, repeated headers, reported authentication, attachment metadata, host occurrences, HTML extraction, lookup outcomes, directory candidates, comparisons, findings, reporting candidates and coverage. Findings point to observation/check IDs. `referenceDomains` are operator-supplied references, not automatically verified domains. Directory candidates and image hosts carry different provenance. No weighted score, malware scanner, external threat feed or official-site fetch is installed. Text reuse records a missing comparison message rather than inventing a corpus search.

The `observations` field records occurrences extracted from the message. A finding with `kind: "observation"` is an informational finding derived from recorded evidence.

Full analyzed results and newly emitted assessment packets use version 2. [Domain comparisons](domain-lookalikes.md) now carry named resemblance observations for different domains, including a complete reference domain embedded in a longer hostname. Embedding observations produce attributed concerns through the existing routing policy. The old comparison fields are no longer emitted. The saved-assessment renderer still accepts version 1 packets because it consumes the recorded evidence rather than recomputing comparisons. Adjacent swaps and Latin/Greek/Cyrillic-folded label matches are concerns for operator references and observations for directory or image references. Independent `mixed_script_label` findings inspect every recorded host even without references or after the comparison budget is exhausted. Unmarked non-image occurrences request assessment; image, quoted, and embedded-message occurrences stay informational. Script mixing alone does not qualify a reporting recipient. General single edits and absent-reference discovery remain deferred.

## Lookup permission

Every library caller supplies `network: { dns, rdap, ipRdap }` explicitly.
The three booleans control DNS, domain registration, and IP registration separately.
There are no library defaults. The analysis copies the permission for its own run
and records it in `lookupPermission`, even if parsing fails or no targets exist.

Use `angry-carp analyze original.eml --offline` to deny all three kinds.
The CLI permits all three when the flag is absent. The Flue command retains its
online behavior and has no offline option.

Denied planned checks remain `skipped` with reason `offline`, including targets
beyond the normal budgets. They use no request or recovery slots and cancellation
does not relabel them. IP addresses discovered through DNS exist only when DNS
ran. Eligible IP literals can still receive registration lookups with DNS disabled.

Intentional offline skips do not request assessment by themselves. Local concerns
and other material coverage gaps still do. A request that misses the planning gate
receives `unavailable` with reason `permission_denied` before transport starts.
That unexpected failure is a routing gap and is never retried. IANA discovery
requests use the permission of the registration lookup that needs them.

Summary and full text name every switched-off lookup kind. With no detected
concerns or material gaps, offline output qualifies the result as the checks that
ran finding no warning signs. It is not a safety verdict. Assessment packets retain
the existing reduced projection and include one citable `lookup_permission`
evidence record naming the disabled kinds. `skippedChecks` keeps its reason/count
shape. Private JSON also retains the complete permission and individual checks.

Reported authentication claims and local findings remain available offline.
Offline does not replay saved responses or sandbox unrelated process networking.
Record-and-replay remains separate benchmark and test work. See
[ADR 0021](adr/0021-treat-network-lookups-as-a-permission.md).

## Selection and limits

Selection is deterministic for the supplied bytes, directory and lookup responses. Live DNS/RDAP data and retrieval times can change between runs.

| Work | Limit and behavior |
| --- | --- |
| Original message | 10 MiB; oversized input fails rather than truncates |
| MIME | 128 nodes including roots; 64 KiB per header block; 512 KiB combined headers; embedded depth two |
| Decoding | 10 MiB combined decoded work, including nested decoding; 512 KiB per text part |
| HTML | Existing 512 KiB input, 200 occurrences and 20,000 visited-node limits per part |
| Host observations | 512; further occurrences produce a coverage gap |
| Directory | 24 distinct name/hostname queries; each lookup retains its own totals and truncation flags |
| Comparisons | 32 distinct observed/reference/source combinations; at most 16 explicit references |
| Findings | 32 image/action registration-domain pairs; 128 displayed findings overall; limits are recorded |
| DNS | 12 name/type pairs per batch, fixed Cloudflare DoH resolver |
| Domain RDAP | Three ICANN registration queries per batch; exact observed hosts remain separate |
| IP RDAP | Three eligible address queries per batch, selected after DNS settles |
| Recovery | At most two attempts per check; additional attempts per family capped at its initial selection count |
| Requests | At most 48 HTTP requests including recovery, counting RDAP bootstrap and registry requests separately; concurrency three |
| Time | 45-second shared cancellation signal; each lookup also retains its 15-second timeout |

These are operational limits, not measured optimum values or a process-memory ceiling. Synchronous parsing is bounded by input size, not interrupted by a timer. Decoders can emit a chunk before detecting the accepted-output limit. Each owned stream pipeline is awaited and settled.

Host priority is action, reported MAIL FROM, return-path, From, Sender, Reply-To, other authentication identities, signature domains, unknown-purpose text references and images. Plaintext URL purpose is not inferred from file extensions or another MIME alternative. DNS selection first reserves up to four queries for MAIL FROM/return-path MX/TXT prerequisites, then fills the remaining budget by that priority. Domain RDAP reserves one From-domain registration before filling by priority. Action/text-reference/image hosts receive A, AAAA and registration-domain NS queries. Mail identities receive MX and TXT queries. Names and exact hosts select directory candidates. Quoted HTML and `>`-marked text, and embedded messages, retain their observations but do not drive current-message network queries. HTML quotation detection recognizes blockquote elements and div elements with a `gmail_quote` class token. Other HTML/prose forwarding boundaries remain uncertain and appear in coverage. HTML quote markers and recovered-tree enclosure are not proof of authorship or rendering.

Only validated names with an ICANN suffix enter automatic DNS/domain RDAP. Literal and returned addresses use a conservative public-address eligibility policy. Querying public DNS can disclose names to the resolver and, on cache misses, authoritative servers. No original message, mailbox address or URL path is sent in these requests. A hostname can still contain a private identifier.

Failures remain in each lookup result. Budgets and cancellation produce explicit skipped checks. A DNS `NXDOMAIN`, empty answer, truncated response, transport failure and unattempted check are distinct. RDAP arrays are bounded without silently shortening returned values. An omitted or failed check does not become a negative finding.

Recovery reuses complete successful checks and preserves before/after results in `retries`. A deferred check records `skipped` before its first attempt. If that attempt fails transiently, it can get one retry while the family's recovery budget remains. A check never gets a third attempt. The recovery budget equals the initial selection count; it is a ceiling, not a guarantee of two attempts for every planned check. Stable plan order selects each round before dispatch, so completion order cannot choose targets.

A failed retry, non-NOERROR response or response with fewer answers retains the earlier partial DNS observations as the check result. Both attempts remain recorded with their times; this is not a claim that the retained answer is the latest. Conflicting or partial coverage still requires assessment. Recovery covers transient transport failures, timeouts, server errors, DNS SERVFAIL/truncation and important work skipped by the first budget. HTTP 429, refused redirects and deterministic parsing/size failures are not retried immediately. The shared deadline is not reset. The HTTP ceiling remains 48. Bulk-mail caching and rate limits across analyses are not implemented.

## RDAP discovery and failures

One analyzer run owns an in-memory discovery loader for domain, IPv4 and IPv6 registries. Concurrent lookups can share a request; completed responses can be reused while fresh. Domain and network registration records are still queried separately. Nothing is cached on disk or shared between analysis runs.

This implements the reuse direction in [RFC 9224 section 8](https://www.rfc-editor.org/rfc/rfc9224.html#section-8) using a conservative subset of [RFC 9111 freshness and age calculations](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.2). Only validated HTTP 200 responses are reusable. `max-age` takes precedence over `Expires`; `Date`, `Age` and request duration reduce remaining freshness. A missing or invalid date, missing explicit freshness, duplicate directives, `no-store`, `no-cache`, `Pragma`, or an unsupported directive disables reuse. `Vary` permits only `Accept` and `Accept-Encoding`, which remain fixed for this loader's requests; other names and `*` disable reuse. The lookup still proceeds. There is no heuristic freshness, conditional revalidation or stale fallback. This is not a general HTTP cache or a claim of complete RDAP conformance.

The run signal owns each shared discovery fetch, with a 15-second request timeout. A lookup retains its own 15-second timeout across discovery and registry work. Cancelling a waiting lookup does not cancel another lookup's discovery request. Cancelling the run cancels the shared transport. Failed or invalid discovery is not retained for a future attempt. Freshness expiry and failed loads can cause more than one request per discovery family; the existing 48-request ceiling remains an upper bound.

Full results retain `discovery.sourceUrl` and its original `retrievedAt`, separately from the registry response's retrieval time. A failed lookup already carries the endpoint where it failed; terminal coverage prints it. Recognized `ENOTFOUND` and `EAI_AGAIN` codes become `name_resolution`; `ECONNRESET` becomes `connection_reset`. Other non-abort transport failures remain `request_failed`. No raw exception, response body or credential is displayed. The model receives the failure category, not these additional diagnostic URLs or discovery metadata. JSON export remains optional.

Discovery reuse reduces requests. It cannot fix an unavailable registry, a failed first discovery request or every local resolver problem. Issue 21 records the observed failures and the verification limits.

## Supply reviewed source notes

Both commands accept `--source-notes <reviewed-notes.json>`. Library callers pass the same array through `sourceNotes`. The schema is exported as `sourceNotesSchema`; invalid notes fail explicitly before lookups. The CLI reads at most 128 KiB, and the schema accepts at most sixteen notes. Example:

```json
[
  {
    "url": "https://support.example.com/product-information",
    "retrievedAt": "2026-09-22T10:00:00Z",
    "displayedDate": null,
    "claim": "The supplier recorded this product statement from the page.",
    "providedBy": "operator",
    "sourceAuthority": "claimed_official",
    "relation": "supports_concern",
    "subjectHosts": ["download.example.com"],
    "messageDateApplicability": "unknown"
  }
]
```

Supply external claims through `--source-notes` to give each one an individually selectable record in the rendered assessment. Claims buried in reviewed text have only the generic text reference. `retrievedAt` preserves the supplied precision: an ISO timestamp or a date in `YYYY-MM-DD` form. Do not invent a retrieval time when only the date was recorded.

`providedBy` accepts `operator` or `agent`; `sourceAuthority` accepts `claimed_official`, `other` or `unknown`. `relation` accepts `supports_concern`, `contradicts_concern`, `context` or `unknown`. Applicability accepts `applicable`, `not_applicable` or `unknown`. Subject hosts are exact hostnames, not suffix matches. These are the supplier's assertions, not verified authority, historical applicability or a verdict. Missing/ambiguous directory matches remain uninformative. Conflicting notes remain separate and trigger assessment rather than overwriting one another.

Notes remain separate from message-controlled observations and receive IDs, `acquisition: caller_supplied_note` and `verification: not_performed`. Their URLs never enter the lookup plan. Explicitly supplied notes are included in the model projection with their full source URLs and claim text, so review those fields for private information too. This is an exception for reviewed source evidence, not permission to disclose extracted email URLs. The analyzer fetches no source pages and performs no semantic product-claim comparison.

Registration dates already stored in RDAP now print with their domain, source URL and retrieval time. Repeated dates remain visible; no age, trusted receipt time or historical registration inference is invented. Authentication claim lines show validated domains and individual claim IDs without mailbox local parts. Terminal output escapes complete Unicode control/format code points.

## Authentication and MIME policy

Mailsplit supplies ordered header fields and independently decoded parts. Tolerant MIME parsing can accept malformed boundaries or transfer encodings without diagnostics. The result is not a MIME conformance verdict. A failed leaf retains an unavailable state without a fabricated decoded size. Flowed text is retained without reassembly. Attachments have filenames, declared media types and exact decoded sizes only when decoding completes; their contents are not retained as decoded binary arrays.

The Authentication-Results reader follows RFC 8601 syntax with per-header isolation. It deliberately rejects trailing semicolons, missing authserv-id and vendor extensions such as `action=none`; their raw header remains in the private record and unparsed coverage is visible. This can reduce coverage of Microsoft-generated headers. There is no relaxed-mode toggle. Unknown result keywords remain literal claims, repeated properties remain ordered, and property values stay opaque until identity validation. Unsupported header versions stop interpretation; unsupported method versions remain recorded but do not select targets.

The DKIM reader extracts tag syntax and duplicate names under RFC 6376. Duplicate-tag signatures do not seed identities. Parsing either header never verifies SPF, DKIM or DMARC. An authserv-id string cannot establish who inserted the header. Original Received, Date and Received-SPF fields remain supplied observations, not trusted receipt proof or fresh verification.

## Reporting derivations

- Registrar contacts remain in RDAP evidence. Candidate promotion requires a resource-specific concern: the action side of an image/action mismatch, the observed side of a resemblance concern, or an exact subject host in a supplied supporting note. Envelope domains and From identities also need their own resource-specific concern; a suspicious action elsewhere in the message does not promote their registrars. Passive images alone do not qualify. Missing justification is recorded; an empty contact stays a channel gap.
- Cloudflare nameservers produce a DNS-role candidate only for a resource with a supported concern. Neither those records nor an IP registration establishes an origin host, Workers or Pages hosting.
- A supplied Received field naming SES produces a qualified email-delivery lead with unknown header provenance.
- A supplied DKIM result naming selector `resend`, together with both current SES MX and SPF configuration at a reported MAIL FROM host, produces a Resend investigation lead. Shared records and a sender-chosen selector do not prove platform custody. A reported failure does not suppress that qualified investigation lead. Missing prerequisites do not become confirmation.

These candidates identify where an investigation request could go. They do not establish abuse, satisfy disclosure conditions or authorize sending. Published channel conditions and source dates remain attached. No Bifrost-specific fact is embedded in general rules.

Candidates identify their affected domain and non-empty subject observation IDs, or this message for a delivery/platform lead. Shared registrars do not merge resource justifications. A supporting note can identify abuse on an image or legitimate domain; directory membership never suppresses it. A contradictory note does not silently erase supporting evidence. AI assessment resolves that conflict before report preparation.

Once the operator chooses report preparation, [provider reporting](../provider-abuse-reporting.md) requires targeted AI research every time to double-check material allegations and current recipients. The [host-assisted reporting command](report-preparation.md) starts a reviewed request and checks attributed research and draft records from the operator's existing AI host. It never browses or sends. Routine analysis/assessment does no browsing, and candidate sites remain prohibited.

## Sources and design

The `gmail_quote` marker also appears in [Mailgun Talon's quotation handling](https://github.com/mailgun/talon/blob/master/talon/html_quotations.py), inspected on 2026-09-22. We record the marker and retain its contents instead of deleting text. Talon also handles cases where a wrapper contains the current body. Our marker is a heuristic, not an RFC rule or proof that the contents belong to an earlier sender; skipped marked content stays visible in coverage.

[ADR 0011](adr/0011-analyze-email-before-assessment.md) records the ownership change and alternatives. The implementation reuses the [MIME review](research/mime-parser-contract.md), [header-reader inspection](research/model-independent-email-analysis.md), [scanner precedents](research/email-analysis-precedents.md), [address-parser review](research/email-address-parser-review.md), [HTML extraction](email-links.md) and [reporting catalogue](reporting-catalogue.md).

Relevant standards are [RFC 5322](https://www.rfc-editor.org/rfc/rfc5322), [MIME RFC 2045](https://www.rfc-editor.org/rfc/rfc2045), [RFC 2046](https://www.rfc-editor.org/rfc/rfc2046), [Authentication-Results RFC 8601](https://www.rfc-editor.org/rfc/rfc8601), [DKIM tag syntax](https://www.rfc-editor.org/rfc/rfc6376#section-3.2), and [RDAP bootstrap RFC 9224](https://www.rfc-editor.org/rfc/rfc9224). They define individual syntax and lookup contracts, not this coordinator or a phishing score.

The MIME adapter uses Node streams and `email-addresses`. It is separate from Flue but is not verified on Workers and is not a credential sandbox. A Workers caller would need a verified MIME adapter/runtime and its own acquisition/storage boundary. Existing pure checks and network owners remain independently callable.

Standalone commands live in `cli/`; reusable output and disclosure functions live in `lib/src/email-analysis/analysis-output.ts`. Bounded file acquisition is the separate `@angry-carp/checks/node/read-input` export. [ADR 0012](adr/0012-separate-cli-from-flue.md) records this dependency boundary. The follow-up issues record known role, recipient-selection and display gaps.

## Unicode concealment and sign-in links

The analyzer inspects decoded subjects, plain-text MIME bodies, and extracted
HTML body-text segments before normalization. It records `Default_Ignorable_Code_Point` counts, longest
runs, counts by character, and at most 16 example UTF-16 offsets per field or
HTML segment.
Counts continue after the example limit. Each record includes the runtime
Unicode version. Raw headers and decoded subjects remain in private full
analysis; the model projection receives generated findings rather than text.

The initial review policy raises a concern for a run of at least 100
consecutive default-ignorable characters, or at least 100 such characters
making up more than half of a field or HTML segment's code points. The denominator includes
whitespace and is not a count of visible glyphs. A run between ASCII letters
also raises a concern unless it consists only of U+00AD soft hyphens. Those
runs remain counted and produce `soft_hyphen_word` observations, because soft
hyphens mark legitimate word-break opportunities. Stuffing thresholds still
include them, and mixed runs are not exempt. This catches interrupted Latin spellings without
claiming to identify a brand or an attacker-controlled template field.
Embedded-message findings remain observations. Whole-body statistics do not
separate inline plain-text quotations. Legitimate preview padding can require
review, and these thresholds have not been calibrated against a mail corpus.

Subject decoding reuses libmime's RFC 2047 decoder, already a Mailsplit
runtime dependency. Invalid raw UTF-8, unsupported decoder charsets, malformed
encoded-word payloads, replacement characters, and remaining encoded-word
markers produce coverage gaps. Invalid encoded-word spans become replacement
boundaries before decoding, so readable words survive without joining across
unreadable content. Valid adjacent encoded words are decoded together to
preserve multibyte characters split between words. Findings label recovered
subject counts as incomplete when decoding has a gap.
This is bounded, tolerant extraction rather
than full RFC conformance validation. Body decoding continues to use the
existing MIME limits and unavailable-content records.

For extracted HTTP links, inspection happens before discarding original URL
spelling. Default-ignorable characters in the authority become evidence even
if URL parsing removes them. The exact `google.com` and `www.google.com`
`/accounts/samlredirect` endpoint with a nonempty `sso_profile` produces
an observation. It does not require assessment on its own.
A profile identifier does not reveal its configured destination. Repeated
profile parameters cannot hide a nonempty value behind an empty first value.
Neither the link nor a redirect is fetched.

Microsoft authorization links are also observations. Recognition covers exact
`login.microsoftonline.com` and `login.microsoftonline.us` hosts with
`/{common|consumers|organizations}/oauth2/authorize` or
`/{common|consumers|organizations}/oauth2/v2.0/authorize`, with an optional
trailing slash. HTTP(S) default ports are supported. Tenant-specific paths,
other identity providers, and other endpoint spellings are not recognized by
this check. Token endpoints and host-name suffix lookalikes do not match.

The generic result's `signIn` distinguishes `none`, `google_saml`, and
`microsoft_oauth`. It replaces the former `googleSamlProfile` boolean.
Microsoft scope evidence records exact `offline_access` and selected mailbox
scope names, including their `https://graph.microsoft.com/` forms. It does not
equate `Mail.ReadBasic` with `Mail.Read`. At most 64 distinct scope strings are
retained internally. Omitted scope occurrences produce `oauth_scope_limit`.
Repeated parameters contribute supplied evidence without predicting server
precedence. Missing client or scope values do not suppress endpoint recognition.
The supplied scope list does not prove what permissions were granted, and
unrecognized scopes do not establish safety.

SSO and OAuth recognition alone does not raise a concern, including when the
link requests mailbox or offline access. Separate suspicious evidence, such as
hidden-character stuffing or a recipient lookalike, still raises a concern.
Incomplete applicable checks can also require assessment. This policy avoids
flagging ordinary company sign-in emails solely for using these flows; it does
not establish that a recognized link is safe.

A `login_hint` mailbox is compared with up to 32 parsed To, Cc, Delivered-To, and X-Original-To addresses
from the same message. A local part that matches ignoring case and a different domain with an
equal Unicode confusable skeleton produce a concern. Skeleton comparison
preserves original domain case, so capital-I/l substitutions survive. This
is a narrow comparison, not general mailbox similarity. Recipient headers
are unverified and may not identify the actual account owner. Local parts,
query values, and profile identifiers are omitted from generated findings.

The local combination rule `concealed_google_saml_recipient_lookalike` adds a
likely-credential-phishing finding when one unquoted, current-message link has
all three properties: a recognized Google SAML profile, at least one hidden
character in its address section, and a recipient-lookalike login hint. It does
not combine signals from different links. Subject stuffing remains separate
supporting evidence; it is not required by this narrow rule. SSO alone, ordinary
soft hyphens, quoted links and embedded messages do not satisfy it.

This rule borrows Rspamd's explicit-combination approach, not its implementation
or thresholds. It is a local policy judgment, not a measured probability. The
rule does not identify the destination's owner or verify the recipient header.
Its record is appended after existing findings, preserving their order. JSON,
saved assessment packets and model evidence receive the same additional record
when retained within the finding limit; existing schema versions stay unchanged.
The terminal uses that retained record for its "Likely phishing" heading and
shows the contributing findings without counting the composite a second time.
Exact composite evidence appears in the default full output. Assessment routing
still requires review, and the AI's conclusion remains separately attributed.

An unreadable recipient header is retained as `recipient_address_unparsed`,
which alone does not request assessment. A usable mailbox hint without any
parsed recipient produces `recipient_comparison_unavailable`. A hint compared
against some parsed recipients while another recipient field failed produces
`recipient_comparison_incomplete`. Both comparison gaps require assessment for
unmarked current-message links. Quoted and embedded links do not require this
comparison to the current recipient.
Unusable sender headers keep their existing material-gap behavior. A hint that
is not a mailbox address makes this narrow comparison inapplicable.

Link inspection is limited to 512 occurrences and eight `login_hint` values
per link. Existing extraction limits still apply. Exhausting either new
limit, or the recipient comparison limit, creates a coverage gap. Hint
domains do not become network lookup targets or reporting candidates. None
of these findings alone promotes a Google, Microsoft, or hint-domain registrar
for an abuse report. Recognized authorization mechanisms alone also do not
establish an abusive sending provider.

The scanners use invocation-local state. Repeating analysis does not append
observations from a prior run. No persistent cache, lock, or new command is
needed. Source lineage, direct-port limitations, and upstream engineering
references are in the [research review](research/invisible-unicode-detection-engineering.md).
The [follow-up source review](research/detection-follow-up-precedents.md)
documents partial decoding, recipient coverage, and the Microsoft adaptation.

### Reusable text and link inspection

HTML body text now feeds the same invisible-character checks as decoded
subjects and plain text. Inline tag splits do not hide interrupted words.
Quoted HTML produces observations rather than unquoted concerns. CSS-hidden
text remains inspectable, but CSS visibility is not computed. A concealment
finding requires assessment; it is not a definitive phishing verdict.

Source-independent checks live outside `email-analysis`:

- `@angry-carp/checks/unicode` exports `inspectDefaultIgnorables`.
- `@angry-carp/checks/link-inspection` exports `inspectSignInLink`.

The link inspector accepts an original spelling, its parsed URL, and optional
`referenceIdentities`. The parsed URL must correspond to the original spelling.
An identity has a source ID, mailbox address, and domain. A web, chat, or social
message caller can supply identities from its own context or omit them. Results
use `identityLookalikes` and `referenceSourceId`; they do not presume email
recipients. No redirects are followed and no destination ownership is inferred.
Email analysis selects recipient headers, assigns provenance and quote context,
and turns these observations into email findings. The existing email finding
code `login_hint_recipient_lookalike` is unchanged.

### Script and CSS evidence

An unquoted current-message script construct produces `html_script_construct`
as a concern requiring assessment. Quoted and embedded-message constructs
remain observations. Event-handler detection uses the `on*` attribute-name
heuristic, so that construct is explicitly described as a candidate. Script
syntax does not prove client execution or phishing. Fixed Rspamd keyword hints
produce `script_keyword_indicators` observations, not an obfuscation verdict.

Inline hiding declarations produce `css_hiding_declaration` observations.
They do not turn an ordinary hidden preheader into a concern. Final visibility
remains unresolved, and CSS failures and parser recovery remain coverage gaps.
None of these findings promotes a new hosting or registrar reporting target.
Generated findings disclose fixed labels, never script bodies or CSS values.
