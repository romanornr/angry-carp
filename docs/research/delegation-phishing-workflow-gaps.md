# Gaps observed during delegation phishing reporting

Observed on 2026-09-26 UTC against the working tree. This records defects,
missing capabilities, and operator workflow mistakes. No fix is implemented
by this document. Private evidence stays outside the repository.

The [invisible Unicode engineering review](invisible-unicode-detection-engineering.md)
compares established source implementations before the first detection fix.
It records porting limits, source attribution, and remaining validation work.

## Case and evidence limits

A Google delegation notification contained a warning that reversed the
direction of mailbox access. The warning used invisible Unicode and a
Google SAML redirect with an opaque profile identifier and a lookalike
domain inside `login_hint`.

The original was parsed locally. No message URL was fetched and no redirect
destination was observed. The saved reduced analysis returned
`no_concerns_detected`. Later host assessment identified the deceptive
instructions. Authentication passes were supplied header claims, not fresh
cryptographic verification.

The host subsequently executed the current TypeScript `parseMessage`,
`reduceUrlForDisclosure`, `lookupDns`, and `lookupIpRdap` functions directly.
These runs are separate from the earlier analyzer result. The privacy
reducer had uncommitted changes, so the private execution record retains
its source digest. Results do not certify a released version.

## Observed gaps and verification targets

| Gap | Evidence and consequence | Verification target for a future fix |
| --- | --- | --- |
| Screening can end before deceptive content receives assessment | The saved packet has only authentication observations and returns `no_concerns_detected`. `routeAnalysis` permits this when no concern or material coverage gap exists. This case's body contradiction and Unicode concealment did not trigger assessment. | A synthetic delegation lure reaches assessment while legitimate delegation notifications remain distinguishable. Do not equate a familiar host or authentication pass with safe content. |
| URL host observations lose distinctions needed for this case | `observeMessage` parses plain-text URLs and records their normalized hostname. Its records do not retain the original hostname spelling, removed U+034F, or the semantic role of `login_hint`. | Preserve evidence of normalization changes and distinguish query-domain leads from actual destination hosts without exposing private query values in routine output. |
| The final SAML destination is unresolved | The email supplies a Google endpoint and opaque profile identifier. DNS for Google or the login-hint domain cannot recover the configured destination. | Represent an unresolved redirect explicitly. Preserve the no-visit boundary; do not infer the destination from `login_hint`. |
| Privacy reduction can remove the resource being reported | The actual reducer returned `disclosable` with `query_removed`, leaving only the generic Google SAML endpoint. Its already-unwrapped input precondition was not established; this was a diagnostic run, not submission eligibility. | A caller keeps privacy eligibility separate from resource specificity and redirect resolution. This sample must not become a report against a generic Google endpoint. |
| Recipient identity is not supplied automatically to the reducer | `parseMessage` exposed sender-related address records but no `To` address in its `addresses` collection. The diagnostic caller used the known case recipient explicitly. | An eventual caller obtains complete recipient identities from an appropriate parsed source, or holds privacy checking when they are unavailable. Do not silently pass an empty identity list. |
| Netcraft sending is not implemented | Source inspection found the privacy reducer but no Netcraft client or submission command. The Netcraft planning map explicitly delivers no sending code. | Expose implemented capabilities accurately. Keep planned sending, configured identity, submission eligibility, and recorded outcomes distinct. |
| Registry redirects stop IP attribution | `lookupIpRdap` returned `unavailable: redirected` for the observed address of the login-hint domain. `requestJson` deliberately rejects HTTP redirects. The destination of that registry response was not inspected. | Evaluate constrained registry referral support separately from candidate-site redirects. Test permitted registry transitions, forbidden destinations, cycles, and request budgets before changing the transport policy. |
| Reporting candidates do not cover general hosting attribution | `deriveReportingCandidates` models registrars, Cloudflare DNS, SES, and Resend leads. It has no hosting role or general mapping from IP records to a hosting report. | Preserve network allocation, DNS service, and demonstrated content hosting as separate relationships. Do not turn an IP allocation into proof of phishing hosting. |
| The host bypassed existing preparation commands | The Google form and Netcraft summary were prepared manually without `report start/check`. The initial run retained the reduced packet but not the full analysis required by those commands. | Exercise acquisition, analysis retention, preparation, research, check, approval, and submission recording as one workflow. Keep full private analysis local and reuse it instead of repeating lookups. |
| Channel coverage and actual reporting paths differ | The case used Google's official form outside the catalogue. Netcraft received a redacted summary by approved email, not a TypeScript URL submission. | Follow the channel update procedure when adding Google. Record each delivery path and its limitations without claiming that manual sending validates planned integrations. |

## Reporting disposition

Google's Gmail abuse form confirmed submission. A redacted email summary
was also sent to Netcraft's published intake through Gmail. Neither result
establishes provider enforcement. The Netcraft summary omitted the full URL,
profile identifier, and original message, limiting its ability to identify
the specific destination.

Spamhaus subsequently confirmed a raw-source phishing submission with a
modified copy that retained the SSO profile identifier. APWG received an
unchanged original as a `message/rfc822` attachment after explicit approval
of full disclosure. Gmail's sent-message read confirmed its name and MIME
type, but the sent attachment was not downloaded for a byte comparison.
Neither submission establishes classification or enforcement.

The login-hint domain's registrar and parking nameservers are investigation
leads only. Their relationship to that domain does not establish ownership
of the SSO profile or hosting of a phishing page. No additional hosting,
registrar, or DNS-provider accusation is justified by the retained evidence.

The next useful evidence is provider information linking the reported
activity to a specific configuration or destination, or independently
obtained destination evidence with provenance. Google already has a report;
a duplicate is not the next step. Its report withheld the opaque profile
identifier and instead supplied message and invitation identifiers. Whether
Google can correlate them is unknown. Any requested supplemental disclosure
requires its own review.

## Missing capabilities exposed by subsequent reporting

### SAML and SSO abuse detection

The inspected source has no dedicated findings for `sso_profile` or
`login_hint`. Hostname checks miss the distinction between a trusted
service and a configuration selected through that service. SAML and SSO
are legitimate features; their presence alone must not produce a phishing
verdict.

Detection needs to preserve and assess these facts together:

- Original URL spelling differs from the parsed hostname because domain
  processing removed Unicode characters.
- A sign-in redirect endpoint selects a configuration by identifier. This
  identifies a configuration, not an observed destination or its owner.
- A query contains a recipient-like address at a lookalike domain. Its
  role differs from a destination hostname.
- The message contradicts the actual delegation direction and adds urgency.
  Authentication of the notification provider does not establish the truth
  of embedded claims.

Acceptance requires a synthetic deceptive notification to reach assessment,
a legitimate SSO notification to avoid an automatic phishing verdict, and
an unresolved destination to stay unresolved. Tests must not fetch candidate
URLs. Other SSO providers need documented endpoint semantics and separate
examples before broader coverage is claimed.

### Detection observations versus unproven explanations

The saved run produced authentication observations but no concern findings.
It actually returned `no_concerns_detected`; a clean result with working
lookups is therefore an observed failure, not just a prediction. A different
run reaching assessment because lookups failed would not show that the
deceptive content was detected.

The attack uses legitimate infrastructure and reported authentication
passes. It does not avoid domains or authentication altogether. The gap is
that these checks do not evaluate the truth of the notification's embedded
claims. Passing them cannot substitute for content assessment.

The following signals can be measured without opening a link, but their
presence does not by itself prove phishing:

| Signal | Missing observation or qualification |
| --- | --- |
| Invisible-character stuffing | Inspect decoded subjects and plain-text bodies, not only HTML or domain labels. Record counts and distribution with a defined denominator before claiming invisible text exceeds visible text. Thresholds remain undecided. |
| Brand obfuscation | Preserve the original spelling and identify invisible characters inserted within a recognizable brand. Domain normalization must not erase the evidence before inspection. Legitimate Unicode use needs negative examples. |
| SSO configuration selection | Record the recognized redirect endpoint and presence of a profile selector. Neither establishes a malicious profile, its owner, or the external destination. |
| Recipient-address resemblance | Compare an address in a link parameter with the actual recipient using locally available recipient data. Retain original case and spelling as evidence alongside comparison forms. A query address is not a destination host. |
| Notification-template anomaly | Record the conflicting delegation claims. Injection through an attacker-controlled display name is a hypothesis in this case; the exact source field and its rendering behavior were not established. |

Unicode coverage must not be restricted to the `Cf` general category.
U+180E is a format character, but U+034F COMBINING GRAPHEME JOINER is a
nonspacing mark in category `Mn`. A format-character-only check would miss
the latter. Broadly flagging all combining marks would also produce false
positives. Character coverage and contextual interpretation require design.

The domain-inspection library already records invisible input characters,
but this does not establish end-to-end coverage: URL extraction can normalize
the hostname before that inspection runs. Extending inspection to subject
and body is a separate gap from preserving original URL evidence.

These observations justify assessment-routing work, not a claim that a new
detector already works. Reliability requires synthetic malicious variants
and legitimate notifications, including plain text, HTML, normal SSO usage,
and legitimate multilingual text. This note makes no comparison with another
vendor's detection coverage and does not claim that all systems miss the case.

Implementation choices, thresholds, and template-specific rules remain open.
Documenting the gaps does not approve a particular detection design.

### Evidence selected for each recipient

Blanket query removal removed the SSO identifier from the initial Google
and Netcraft reports. The workflow needs to distinguish service configuration
identifiers, recipient information, and tokens that perform account actions.
Unknown parameter semantics require review; names alone do not prove safety.

Approval must bind all outgoing evidence, including retained identifiers
and attachments. Redacted copies must be labeled as modified, with their
verification limits. Different recipients can receive different approved
evidence without changing the private original or implying equal usefulness.

### APWG original-message reporting

APWG's [published instructions](https://apwg.org/reportphishing), rechecked
during this follow-up, prefer forwarding suspected phishing as an attachment
to `reportphishing@apwg.org`. APWG retains submissions for analysis and
archiving within its vetted member community. It links a web alternative
when mail forwarding is blocked.

Existing research documents describe APWG, but the executable reporting
catalogue lacks a threat-intelligence recipient role. The strict
`reportDraftSchema` supports a destination, subject, and body, not attachments.
Successful host-connector sending does not implement APWG support in the repo.

Missing features and their acceptance conditions are:

- A verified APWG route with an intelligence-sharing purpose, distinct from
  provider takedown requests and Netcraft URL submissions.
- Original `.eml` attachment handling with MIME metadata and a source digest
  bound to approval. An offline round-trip test must preserve source bytes
  and reject an attachment changed after review.
- Disclosure review for full-message retention, personal information, and
  action tokens. This case's approval is not permission for future reports.
- A labeled redacted alternative that explains the evidence lost rather
  than claiming equivalence to the original.
- Verification of sent recipients, cover text, and attachment metadata,
  plus byte identity when retrievable. Sending, acknowledgement,
  classification, and enforcement need distinct recorded outcomes.
- A blocked-delivery outcome and verified fallback without duplicate
  submissions or silently changing the approved disclosure.

Originals must remain out of model context. Preparing an attachment must
not render its contents as live HTML or fetch its links.

### Google forms and browser submission

The [Gmail abuse form](https://support.google.com/mail/contact/abuse),
rechecked during this follow-up, is the verified provider intake used here.
It requests contact and reported-account addresses, headers, and body, with
optional subject and context. Google discourages duplicate submissions and
normally replies only when more information is needed.

This does not establish that the form is Google's only reporting option.
Gmail's native phishing action is a separate message-level route. A suitable
Workspace or Cloud Identity SSO-configuration abuse intake remains unverified.
The workflow must retain that routing gap rather than invent an abuse
mailbox or assume a legal-content form has the required scope.

Although the catalogue models form destinations, preparation cannot bind
individual form fields or record browser delivery. Missing support includes
an approved field payload, private transfer into the browser, validation
handling, login or CAPTCHA handoff, and a visible submission receipt.
Uncertain outcomes require reconciliation before retrying.

Acceptance requires matching fields to the approved payload, recording
line-ending changes, and distinguishing a filled form from a submitted one.
Authentication challenges stay with the operator. Provider-specific reply
and duplicate policies must govern follow-up. Success with redacted fields
does not establish that every investigative evidence requirement was met.

### End-to-end execution and reporting language

The host wrote reports before checking TypeScript capabilities and retained
only a reduced packet rather than the full local analysis needed by
`report start/check`. This was an execution failure as well as a
discoverability problem.

An end-to-end evaluation must retain the required private artifacts, invoke
existing preparation checks, and identify missing capabilities before using
host fallbacks. It must pause and resume correctly when the operator stops
submission. Manual success is not evidence that these steps are implemented.

Natural wording for investigation limits was added to the shared reporting
guide and rebuilt into CLI resources. That documentation change is complete;
the features above remain unimplemented by this review. Reports must also
identify the correct actor: the operator later disclosed clicking the link
without entering anything, while the assistant never followed it. Statements
about the investigation must not imply that nobody clicked the message.

## Reproduction and follow-up scope

Private records include `packet.json`, `netcraft-typescript-check.json`,
`provider-typescript-lookups.json`, and the Google, Netcraft, Spamhaus, and APWG
submission receipts. They contain sensitive case data and are not repository fixtures. Synthetic
fixtures must replace recipient identities, profile values, and delegation
tokens before regression work.

Repository documents and fixtures must not contain the operator's email
address, encoded versions of it, original message identifiers, actual SSO
profile values, or delegation action tokens. Use synthetic addresses under
reserved example domains and synthetic configuration identifiers. Private
case records remain separate from repository documentation.

Relevant implementation and plans:

- [Analysis routing](../../lib/src/email-analysis/routing.ts)
- [Host observations](../../lib/src/email-analysis/observations.ts)
- [URL privacy reducer](../../lib/src/url-privacy/reduce-url-for-disclosure.ts)
- [Lookup transport](../../lib/src/lookups/request-json.ts)
- [Reporting candidates](../../lib/src/email-analysis/reporting-candidates.ts)
- [Report preparation](../report-preparation.md)
- [Netcraft implementation plan](../planning/netcraft/map.md)
- [Channel update procedure](../updating-reporting-channels.md)

The proposed order is detection and assessment routing, preservation of
useful evidence through preparation, then APWG attachment and Google form
support. Each increment needs separate implementation review and acceptance
evidence. Registry referral support and Netcraft delivery are separate
capabilities; neither alone resolves an opaque SAML destination. This review
adds no sending code or catalogue routes.

## First detection increment

A subsequent uncommitted implementation adds decoded-subject and plain-body
Unicode observations, original-link authority inspection, Google SAML profile
observations, and a narrow same-local-part recipient-domain skeleton check.
The [analysis guide](../email-analysis.md#unicode-concealment-and-sign-in-links)
records the implemented policy and limits. Synthetic tests reproduce the
previous no-concerns result under successful lookup fixtures, then verify
concern-based routing with the new checks.

This does not close destination resolution, template-injection provenance,
general SSO detection, or reporting workflow gaps. An interrupted ASCII word
is detectable without proving which brand it represents. No claim is made
that this implementation outperforms another product.
