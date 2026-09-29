<div align="center">

<img src="assets/angry-carp.png" width="220" alt="An angry carp leaping out of the water" />

<h1><code>angry-carp</code></h1>

<strong>They cast the bait. The carp snaps the rod.</strong>

<p>Checks suspicious emails without opening their links, shows you the evidence, and finds who can take the scam down.</p>
<p><b>Runs on your machine. No account needed, and AI is optional.</b> Use your terminal, or let Claude Code, Codex or Flue do it for you.</p>

<p>
<a href="#try-it"><img src="assets/icons/claude-code.svg" width="28" height="28" alt="" /> Claude Code CLI</a> &nbsp;&nbsp;
<a href="#try-it"><img src="assets/icons/codex.svg" width="28" height="28" alt="" /> Codex CLI</a> &nbsp;&nbsp;
<a href="#use-it-with-the-flue-agent"><img src="assets/icons/flue.svg" width="28" height="28" alt="" /> Flue</a>
</p>

<br />

<a href="#what-it-catches">What it catches</a> &nbsp;•&nbsp;
<a href="#try-it"><b>Try it</b></a> &nbsp;•&nbsp;
<a href="#see-it-in-action">See it in action</a> &nbsp;•&nbsp;
<a href="#checks-and-algorithms">Under the hood</a> &nbsp;•&nbsp;
<a href="#reporting">Reporting</a> &nbsp;•&nbsp;
<a href="#faq">FAQ</a>

<br />
<br />

<a href="https://nodejs.org"><img src="https://img.shields.io/badge/Node.js-24-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 24" /></a>
<a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript strict" /></a>

</div>

**The breach is real. The login page is fake.** Phishing arrives when you are already expecting an email: after a hack in the news, a delivery or a password reset. Angry Carp checks it for you without opening a single link. [Why this exists](#why-this-exists).

<p align="center">
<img src="assets/demo/demo.gif" alt="Terminal recording: angry-carp analyze on a synthetic email reports 150 hidden characters in the subject, a hidden character inside a google.com link, a Google single sign-on link, and a sign-in hint imitating the recipient's address." width="900" />
</p>

## What it catches

- **Lookalike domains**, including letters borrowed from other alphabets and brand names hidden inside longer names.
- **A logo from one site with a button to another.** Borrowed branding doesn't hide where the click goes.
- **Registration dates** for the domains involved, so a lookalike registered last month stands out next to the brand's years-old domain.
- **Hidden characters** that pad a subject or split words so filters and readers miss them, including inside a link's hostname.
- **Traps inside genuine emails.** Attackers can abuse genuine service notifications that pass authenticity checks. Angry Carp notes sign-in links that select an organisation's sign-in setup or request mailbox access. These links alone do not raise a concern. Sign-in hints that imitate your address, such as `gmaiI.com` with a capital I, do.
- **Hidden content and scripts:** text hidden with inline styles, and script code inside the email.
- **Who to ask:** the registrar, DNS provider and sending service, with their abuse contacts where available.
- **Planned: mailbox labels and cleanup.** Today, you decide what to delete.

## Try it

<img src="assets/icons/codex.svg" width="26" height="26" alt="" /> **Codex** &nbsp; · &nbsp; <img src="assets/icons/claude-code.svg" width="26" height="26" alt="" /> **Claude Code** &nbsp; · &nbsp; **Other agents with a shell**

**Let your agent handle the setup.** Paste this into your coding agent:

```text
Set up Angry Carp from https://github.com/romanornr/angry-carp.
Follow cli/README.md to install the CLI and skill for this host.
Then ask which emails I want checked and follow the bundled workflow.
Do not open links from the emails.
```

Your agent needs shell access and Node.js 24. Installation follows its usual approval process. You do not need Flue or an MCP server.

A check takes under a minute. The email is read on your machine: only domain names and IP addresses are looked up, and no link is ever opened. [What leaves your machine](#what-leaves-your-machine) has the details.

<img src="assets/icons/gmail.svg" width="22" height="22" alt="" /> **Use Codex's Gmail connector.** Ask Codex to check a message from Gmail through its existing connection, with no Google API setup. It saves the original to a private file without reading it into the conversation. Other agents' connectors, including Claude's, would show the whole email to the model, so the workflow asks them for an original `.eml` file instead.

**No agent?** Save the email as a file and use the [terminal quick start](#quick-start), or run the [Flue agent](#use-it-with-the-flue-agent).

**No shell access?** The [portable assessment playbook](phishing-triage.md) works in any AI chat, with nothing to install. Give it a redacted email and any lookup evidence you gathered yourself.

<details>
<summary><b>Prefer to set it up yourself?</b></summary>

### 1. Make the command available

Complete the [quick start](#quick-start), then run this from the repository root:

```sh
export PATH="$(pwd)/node_modules/.bin:$PATH"
angry-carp --help
```

Launch your agent from this shell so it inherits the command's path. The executable works outside the checkout too. For a separate installation, see the [CLI installation guide](cli/README.md#install-the-built-packages-outside-the-repository).

### 2. Give your agent the skill

Run `angry-carp instructions skill` and save its output as `SKILL.md` in your host's skill directory. Review any existing file before replacing it.

| Your agent | Save the skill here | Invoke it with |
| --- | --- | --- |
| Codex | `~/.agents/skills/angry-carp/SKILL.md` | `$angry-carp` |
| Claude Code | `~/.claude/skills/angry-carp/SKILL.md` | `/angry-carp` |

For another shell-capable agent, ask it to run `angry-carp instructions` and follow the returned workflow. No skill installer is required.

Once configured, ask your agent to check `/absolute/path/example.eml`. The [agent workflow](cli/agent-workflow.md) covers structured results, assessment and report preparation. Mailbox access comes from your host; Angry Carp does not install a connector.

</details>

## See it in action

Two real cases, told in full. Hostnames are replaced by example names where they would identify anyone.

<details>
<summary><b>Case 1: a lookalike download button.</b> A crypto-wallet newsletter with the real logo, but a download button on a recently registered lookalike domain.</summary>

An email promoted a crypto-wallet app. In the mail client it looked like the brand's own newsletter: the real logo, and headers reporting SPF and DKIM passes. The analysis, with no AI, found:

- **The logo and the button go to different places.** The images load from the real brand's domain. The download button leads to a lookalike domain.
- **The lookalike is new.** It was registered in August 2026. The real brand's domain dates from 2021.
- **There is someone to ask.** The lookalike's registrar, its DNS provider and the services that sent the email can each be asked to investigate.

<details>
<summary><b>Show the terminal output</b> (example hostnames, installer never downloaded)</summary>

```text
$ npm --silent run analyze -- evidence/emails/example.eml

AI assessment required: concerns_detected.

- Image host wallet.example and action host wallet-apps.example use different
  registration domains. This does not establish ownership or deception.
- wallet-apps.example resembles wallet.example: reference label inside a longer
  label. Reference source: message_image. This does not establish ownership or
  deception.
- DKIM=pass (header.i domain=newsletters.example) is a supplied header claim. Receiver
  provenance is unknown; fresh verification was not performed.
- SPF=pass (smtp.mailfrom domain=send.newsletters.example) is a supplied header claim.

Reporting candidates (no reports sent):
- Example Registrar (registrar, wallet-apps.example)
  Contact: abuse@registrar.example.
  Source: https://rdap.registrar.example/domain/wallet-apps.example; retrieved 2026-09-23
- cloudflare (dns, wallet-apps.example): Nameservers support a DNS relationship,
  not origin hosting, Workers or Pages.
- amazon-ses (email-delivery, this message): Supplied Received header names SES.
- resend (sending-platform, this message): Reported resend selector plus current SES
  MX/SPF configuration supports an investigation request, not proof of Resend handling.

Registrations (reported dates; no age or trusted receipt time inferred):
- wallet-apps.example:  2026-08-22T08:39:39Z
- newsletters.example:  2026-08-23T07:13:28Z
- wallet.example:       2021-02-05T08:56:34Z

Coverage:
- registrar_contact_without_resource_concern (3)
- Fresh authentication verification, payload scanning and official-site verification
  were not performed.
- Text reuse comparison skipped: no second message supplied.
```

</details>

One email, several leads: the borrowed branding, the lookalike download, registration dates and provider roles. Lookup records retain source URLs and retrieval times; local findings point to their recorded observations. The terminal does not print the body or raw headers.

</details>

<details>
<summary><b>Case 2: a real Google email with a trap inside.</b> Sent by Google itself and passing every authenticity check, yet carrying hidden characters and a sign-in address imitating the recipient's.</summary>

This one came from Google itself. It was a genuine Gmail delegation notice, sent by `delegation-noreply@google.com`, and its headers reported SPF, DKIM and DMARC passes for `google.com`. Every standard check says "clean". The analysis, with no AI, still found:

- **The subject was padded with more than 600 invisible characters**, a known trick to hide the real subject and slip past filters.
- **The sign-in link hid an invisible character inside `google.com`.** Browsers remove it, so the link still opens Google, but its spelling was altered.
- **The link pre-filled a sign-in address that imitated the recipient's**, with `gmaiI.com` (capital I) in place of `gmail.com`.
- **The link loaded someone else's sign-in setup** through Google's single sign-on. Only Google can see where that setup leads, so this is noted rather than flagged on its own.

Where it led: the case was reported to Google, Netcraft, Spamhaus and APWG. The parked lookalike domain `gmaii.com` was checked and cleared: it cannot receive mail, and nothing links it to the phishing page.

</details>

## Why this exists

**Phishers never let a crisis go to waste.** You're waiting for the exchange to tell you whether your money is safe. The hack is all over the news, and they've promised an email. The phishing email looks like that update: it knows your name, mentions the incident and asks you to sign in. The link opens a convincing copy of the login page, which collects your credentials while you try to protect your money.

<details>
<summary>Real attacks behind this example</summary>

- [Coinbase's May 2025 disclosure](https://www.coinbase.com/blog/protecting-our-customers-standing-up-to-extortionists) describes stolen customer information used to impersonate support and trick customers into transfers.
- [Binance's phishing-email examples](https://www.binance.com/en-GB/support/faq/examples-of-phishing-emails-360020817051) show verification links leading to fake login pages that collect passwords and 2FA backup keys. A separate example delivers malware disguised as a PDF.

</details>

Recognising the trap is one thing. Getting the operation investigated means inspecting headers, tracing domains and finding the providers who can act on your evidence. Angry Carp does both jobs:

- **Check your mail.** Let your connected agent work through the messages you authorize, or check one from the terminal. Get findings to help decide what to keep, delete or report. You don't have to spot the suspicious message first.
- **Help dismantle the campaign.** Trace the domains, hosting and email services involved. Prepare evidence-backed reports for the providers who can remove pages, suspend domains and disable abusive accounts. The aim is to interrupt the operation and make phishers rebuild.

The checks apply published standards and research instead of a model's guess: Unicode confusable detection for lookalike spelling, RDAP for registration records and, when you supply two messages, Winnowing text fingerprints. [See the algorithms and their limits](#checks-and-algorithms).

The carp's revenge is paperwork, addressed to the people who can pull the plug.

## Quick start

You need Node.js 24.

```sh
git clone https://github.com/romanornr/angry-carp
cd angry-carp
npm ci     # installs all workspaces and builds the library and CLI
npm test   # optional, runs every workspace's tests
```

Export the suspicious email as an original `.eml` with full headers and put it in `evidence/emails/`, which Git ignores.

> [!TIP]
> Most mail clients call this "Show original", "View source" or "Save as .eml". Export the message itself. Inline forwards can lose headers. Attaching the original preserves more structure, but the analyzer treats that attachment as embedded content and reports its coverage separately.

```sh
# analyze it, print findings, print nothing from the body
npm --silent run analyze -- evidence/emails/example.eml

# same, plus the complete private record as JSON (mode 0600, never overwrites)
npm --silent run analyze -- evidence/emails/example.eml --json evidence/emails/example.analysis.json

# inspect an HTML fragment on its own, no network, no MIME
npm --silent run extract:links -- evidence/example/body.html evidence/example/links.json
```

To compare against a domain you know is genuine, add `--reference-domain <domain>` once per domain. Flue triage accepts it too. Supply only domains you chose yourself, never ones taken from the message. They enable adjacent-swap and Latin-folded-label concerns and are disclosed in comparisons.

Analysis saves no output file unless you request `--json`. That file is the complete private record: decoded bodies, headers, full URLs and attachment metadata. Keep it under `evidence/`; it is not the reduced input used by Flue.

You can stop here with the terminal findings, or continue with AI assessment and report preparation below.

## How it works

```text
 original.eml
      │
      ▼
 ┌────────┐   ┌─────────┐   ┌─────────┐   ┌─────────┐   ┌────────┐
 │ parse  │──▶│ observe │──▶│ look up │──▶│ compare │──▶│ derive │
 └────────┘   └─────────┘   └─────────┘   └─────────┘   └───┬────┘
  MIME parts   host roles    DNS + RDAP    brands +      findings,
  headers      and context  never the     lookalikes    candidates,
  auth claims  link, image,  link itself   logo vs       and every
               From, DKIM                  button        check that
                                                         did not run
                                                            │
                    ┌───────────────────────────────────────┴───────┐
                    │ checks clear                      concern or gap│
                    ▼                                                ▼
             print and stop                                ┌──────────────────┐
             zero tokens                                   │ model (optional) │
                    │                                      │ reduced input in │
                    │                                      │ evidence IDs out │
                    │                                      └────────┬─────────┘
                    └──────────────────┬────────────────────────────┘
                                       ▼
                        optional report preparation
```

Everything above the fork is plain TypeScript with no model, no account and no API key. Asynchronous work shares a 45-second deadline, parsing has size limits, and no check opens the suspicious link. The model box runs only if you use the AI command, and even then only when the fork goes right. The last box is where a human decides.

RDAP, if you have not met it, is the modern replacement for WHOIS: a JSON API for registration dates, available registrant details and abuse contacts. Identity fields can be absent or redacted. Angry Carp uses it for domains and for IP addresses.

## Why not let the agent do all of it?

**Every email gets the same checks.** Code selects and runs the checks and records what didn't run. A model doesn't decide which steps to skip.

**The facts can't be made up.** The model picks a hypothesis and points at evidence. Code prints the recorded facts behind it. During development a model called infrastructure a proxy with no evidence. That can no longer reach the output.

**Routine checks cost nothing.** Parsing, lookups and comparisons run as code, with no tokens. AI is only asked when something looks wrong or a check couldn't finish.

This is not a measured accuracy claim. "No concerns" is not a safety verdict, and the model can still reach the wrong conclusion.

<details>
<summary><b>How the split works and where it stops</b></summary>

**The checks have a plan.** Host roles determine lookup priority. DNS, domain registration and IP registration share a bounded request budget, with up to 48 HTTP requests including recovery. The selection rules are explicit; live DNS and registry answers can change between runs.

**The suspicious site stays unopened.** The analyzer parses links as data and queries DNS and registries. The bundled assessment model has no browser or fetch tool. There is no candidate-page visit hidden in the analysis.

**Missing evidence stays visible.** Timeouts, skipped lookups and unreadable parts are recorded. The terminal prints the deterministic findings before an optional model call, so even a failed assessment cannot take those findings away.

**Provider roles come from recorded evidence.** During development, a model called infrastructure a proxy without supporting evidence. Provider routing now stays outside the Flue assessment input. The terminal displays the recorded roles and reporting candidates separately.

**You choose what the model reads.** Flue sends selected findings, host roles, comparisons, registration chronology and check outcomes, plus selectable evidence records and your reviewed text. Raw MIME and unreviewed bodies stay in the runtime. The [disclosure section](#what-leaves-your-machine) covers source notes and other AI hosts.

**The model selects; code renders.** Concern, confidence, a hypothesis and evidence IDs form the answer. The terminal displays the stored facts behind those IDs. An unknown ID fails visibly. The model can still choose a wrong hypothesis, but it cannot add an invented factual paragraph to this display.

**Routine checks cost no model tokens.** Parsing, lookups, directory matching and domain comparisons run without inference. When applicable checks finish without concerns or material gaps, the Flue command stops before loading credentials or opening a conversation.

This split has not been benchmarked against an agent-only workflow or a labelled phishing corpus. Routing is an attention policy, and deceptive prose without an implemented signal can pass it. The benefit we can demonstrate today is that check execution, evidence retention and factual rendering no longer depend on what the model chooses to mention.

A domain also does not need to appear on a blocklist before these checks can examine it. The analyzer compares its spelling and context and retrieves its registration record directly. The detection research explains why list membership alone is insufficient.

</details>

## How much it catches

Measured offline on public labelled mail: 481 phishing emails from Jose Nazario's 2025 collection, and 2,750 legitimate emails from the SpamAssassin corpus.

```mermaid
xychart-beta
    title "Phishing emails flagged, out of 481"
    x-axis ["Day 1", "Day 2"]
    y-axis "Emails flagged" 0 --> 481
    bar [166, 181]
```

Day 2 caught 15 phishing emails that nothing else had, without flagging any more legitimate mail.

<details>
<summary><b>Every run</b></summary>

| Change | Date | Phishing flagged (of 481) | Ordinary mail flagged (of 2,500) | Spam-like legitimate mail flagged (of 250) |
| --- | --- | ---: | ---: | ---: |
| Built-in checks | 2026-09-27 | 166 (34.5%) | 2 | 146 |
| + offline rule engine, first 6 rules | 2026-09-28 | 166 (34.5%) | 2 | 146 |
| + rule for WordPress links carrying your address | 2026-09-28 | 181 (37.6%) | 2 | 146 |

Flagged means at least one concern for you to review, not a verdict. Legitimate mail was first measured on 2026-09-28, with the same built-in checks. [The benchmark guide](experiments/phishing-corpus/BENCHMARK-MQL.md) reproduces these numbers.

</details>

## Current limits

- **Automatic spam filtering is planned.** Mailbox monitoring, filtering and cleanup could run through Flue or another integration. Today, use the CLI or let your connected agent check the messages you authorize.
- **Detection is not a safety guarantee.** No concerns means the implemented checks found no signal, not that the email is safe. The system has not been calibrated against a labelled corpus.
- **No page scanning.** The analyzer does not open suspicious links or load their images.
- **Reports are not sent automatically.** Today it prepares and checks the draft. You review and send it.

## <img src="assets/icons/flue.svg" width="24" height="24" alt="" /> Use it with the Flue agent

Flue is a TypeScript framework where an agent is an ordinary function: you compose the model, the tools and the storage in code ([flueframework.com](https://flueframework.com/)). Angry Carp ships one Flue agent. It runs the same deterministic analysis, and when routing calls for it, talks to a model through your ChatGPT subscription. No API key. The current default model is `openai-codex/gpt-5.6-sol`.

Sign in once. The command prints a link and waits for the browser to call back on `localhost:1455`.

```sh
npm --prefix flue run auth:login
```

Run an assessment. Flue sends selected analysis fields, selectable evidence records and one text file that you prepare: the scam's own wording, with your data taken out. Keep the lure ("your wallet will be locked in 24 hours"). Remove what is yours or someone else's: your name and address, order numbers, tracking tokens in links, quoted earlier conversations, signatures.

> [!WARNING]
> That file goes to the model exactly as you saved it. Nothing rewrites or redacts it for you.

```sh
npm --silent --prefix flue run triage -- ../evidence/emails/example.eml --reviewed-text ../evidence/emails/example.prepared.txt
```

What happens next depends on the checks:

- **Nothing looks wrong:** no concerns, and no important check left unfinished. It prints the findings and stops. No sign-in, no model call.
- **Something needs a look, and you supplied your reviewed text:** it prints the findings, asks the model, then prints its assessment.
- **Something needs a look, but you supplied no reviewed text:** it prints the findings and stops with exit code 2. It never sends the original email in its place.

The model cannot browse, run commands, or read your files or mailbox. Its only tools compare two texts for reused passages and submit its answer.

Your login is stored in `flue/auth.json` (plaintext, readable only by you, ignored by Git) and conversations in `flue/data/flue.db`. Sign out with `npm --prefix flue run auth:logout`. The [agent guide](flue/README.md) covers storage and what the runtime can and cannot isolate.

## What leaves your machine

- **Email parsing happens locally.** The analyzer reads the original on your machine. It does not upload the email to run its checks.
- **Lookups send selected names and addresses.** Cloudflare receives DNS queries. IANA supplies registry discovery data, then the selected registries receive domain or public-IP queries. The suspicious page and its images are never fetched.
- **Optional Flue assessment sends selected evidence.** On concerns or important gaps, it sends selected records, your reviewed text and any supplied source notes to OpenAI through your ChatGPT login. Completed checks with no concerns need no AI assessment.

Using Codex, Claude Code or another host? Its own permissions and data handling apply. The [agent workflow](cli/agent-workflow.md) keeps originals and full private records out of model context, but does not enforce a filesystem sandbox.

<details>
<summary><b>Request limits, private files and exactly what AI receives</b></summary>

Installation, login and research in another AI host have their own network activity.

Initial budgets allow 12 DNS queries, three domain registrations and three IP registrations. Recovery can extend those allocations, with at most two attempts per check and 48 HTTP requests overall. See [selection and limits](docs/email-analysis.md#selection-and-limits).

Hostnames can contain tracking identifiers. DNS sends them to the resolver and may cause queries to authoritative servers. Preserve the original unchanged; if you redact before analysis, use a separate copy and record that the input was modified.

Flue's automatic projection excludes raw headers, unreviewed bodies, attachments, filenames, extracted URL paths and raw DNS answers. Your reviewed text is sent unchanged. Optional `--source-notes` includes supplied claims and full source URLs. Hostnames can still identify recipients, so this is reduced disclosure, not anonymization.

Those restrictions belong to the Flue integration. A separate coding agent that reads the private JSON can see its bodies, headers and full URLs. Git ignore rules and file permissions do not restrict a process running as your user.

</details>

## What wakes the model up

DNS and RDAP run during evidence collection, before the assessment decision. They do not wait for a phishing verdict. The analyzer deduplicates eligible targets and bounds the requests. If applicable checks finish without concerns or important gaps, Flue skips the AI assessment. Targeted web research happens when you choose to prepare a report.

**Asks the model to look:**

- A hostname looks like a reference or brand domain (Unicode skeleton match or label containment).
- Images and action links live on different registrable domains.
- A reported SPF, DKIM or DMARC fail, softfail or policy result.
- Hidden characters padding a field or splitting a word, or hidden inside a link's hostname.
- A sign-in hint that imitates a recipient's address.
- Script code in the email's HTML.
- A supplied note that disputes or supports abuse.
- Unparsed sender identities or content that could not be read.
- Important DNS or registration checks still incomplete after bounded recovery.
- Hosts inside quoted or forwarded messages that were not queried.

An SPF, DKIM or DMARC pass does not wake the model, and it does not make an email safe. Phishers pass them easily from domains they registered themselves.

A concern triggers interpretation. A reporting candidate identifies somewhere to investigate. Neither automatically sends a report.

## Checks and algorithms

These are working algorithms and parsers, not tasks handed to a chatbot. The [`@angry-carp/core` library](core/README.md) exposes them independently of Flue. They follow the stages in [How it works](#how-it-works).

**Parse:** read the email safely, one part at a time.

- **MIME:** splits the original into ordered headers and independently decoded parts, so one broken part does not hide the rest. Uses `@zone-eu/mailsplit`.
- **Addresses:** reads From, Sender, Reply-To and Return-Path. Also reads To, Cc, Delivered-To and X-Original-To, only to compare sign-in hints with the recipients. They are never looked up. Uses `email-addresses`.
- **Authentication claims:** reads Authentication-Results and DKIM-Signature as claims someone made, not facts. Strict RFC 8601 reader with per-header isolation, RFC 6376 tag reader.
- **Links and images:** records image sources, action destinations and which link wraps each image, so borrowed branding does not hide where the button points. Uses `parse5` and WHATWG URL.
- **Subjects:** decodes `=?charset?...?=` pieces with libmime and keeps the readable part when one piece is broken.
- **HTML text:** extracts the text in document order, ending words at tags such as `<p>` and `<br>` and joining them across `<b>`, as Rspamd does.
- **Quoted replies:** marks `blockquote`, Gmail quote wrappers and `>` lines, so hosts in a quoted reply are not treated as current. A heuristic shared with Mailgun Talon.

**Look up:** ask public registries, never the suspicious site.

- **DNS:** finds where each link's domain points and who handles its mail, without visiting it. Uses Cloudflare DNS over HTTPS (A, AAAA, NS, MX and TXT records).
- **Domain registration:** registrar, registration dates and available abuse contacts. RDAP with IANA bootstrap (RFC 9224), registrable domain from the Public Suffix List via `tldts`.
- **IP registration:** finds which network owns a server's address. Uses IP RDAP.
- **Recovery:** retries transient failures, at most twice per check, inside a shared budget.

**Compare:** spot imitations, hidden tricks and reused text.

- **Brand references:** matches hostnames and display names against a pinned snapshot of the 2FA Directory, crowdsourced service and domain associations.
- **Lookalike domains:** catches domains made to look like a real one: letters from other alphabets, swapped letters, or a brand name inside a longer name. Uses Unicode's confusable-character rules (UTS #39). Containment catches `wallet-apps.example` against `wallet.example`. Suffix-aware parsing keeps `paypal.com.attacker.net` from passing as a PayPal subdomain.
- **Hidden characters:** counts Unicode's invisible "default-ignorable" characters in subjects, plain text, HTML text and link hostnames, before any processing removes them. Long runs and words split by them raise a concern. A word split only by soft hyphens is noted, because soft hyphens also mark normal line breaks.
- **Sign-in links:** recognises Google single sign-on links, which load an organisation's sign-in setup, and Microsoft links asking a user to approve an app, including requests for mailbox access and `offline_access`. It compares a link's `login_hint` with the recipients and flags a lookalike such as `gmaiI.com`. It cannot see where the setup leads or who owns the app.
- **Hidden content:** records inline styles that hide content (`display:none`, `visibility:hidden`, `opacity:0`), parsed with CSSTree. It notes them without claiming the content is hidden, because other styles can override them and newsletters hide preview text legitimately. Script elements, script links and event handlers raise a concern. Rspamd's list of suspicious script words is noted as a hint.
- **Reused passages:** finds text copied between two messages, the way plagiarism checkers do, which helps link emails from the same campaign. Uses [Winnowing](docs/text-reuse.md#algorithm-and-returned-evidence) (Schleimer, Wilkerson and Aiken, 2003). Shared runs of about eight words are reported, and every match is double-checked.

**Derive:** work out who can act, and prepare the paperwork.

- **Reporting candidates:** finds who can take it down: the registrar of a suspicious domain, Cloudflare when it serves the domain, and the service that sent the email, such as Amazon SES or Resend. Each is somewhere to ask, not proof they are involved, and nothing is sent without you.
- **Report preparation:** makes sure a report draft still matches the analysis it came from, so a report never cites evidence from a different email. Uses file fingerprints (SHA-256), an idea from in-toto. It checks consistency, not whether the research is true, and it never sends.

<details>
<summary><b>Limits of each check</b></summary>

- **MIME:** 10 MiB, 128 parts, embedded messages two deep. Malformed boundaries are accepted silently.
- **Addresses:** no encoded-word decoding, no internationalized domain conversion.
- **Authentication claims:** never verifies SPF, DKIM or DMARC. Rejects vendor extensions such as Outlook `action=none`, so some Microsoft headers are recorded as unparsed.
- **Links and images:** 512 KiB, 20,000 nodes, 200 occurrences. No CSS, SVG, forms, QR codes or `cid:` images.
- **Quoted replies:** a heuristic. Skipped content is reported, not deleted.
- **DNS:** 12 initial queries, plus bounded recovery. NXDOMAIN, empty, truncated, failed and never-attempted are five different outcomes.
- **Domain registration:** 3 initial domains, plus bounded recovery. No WHOIS fallback, no redirects.
- **IP registration:** longest-prefix bootstrap. 3 initial addresses, plus bounded recovery. Private ranges excluded. Network records do not identify origin hosting or a service product.
- **Recovery:** rate limits and deterministic failures are not retried.
- **Reporting candidates:** rules exist only for registrars (when that domain raised a concern), Cloudflare nameservers, Amazon SES in a Received header, and Resend's DKIM selector together with SES mail records. Other providers are recorded as gaps rather than guessed.
- **Brand references:** incomplete and not a blocklist. No match means nothing.
- **Lookalike domains:** methods are UTS #39 skeletons, label containment, full-domain embedding, adjacent swaps and Latin folding. Unicode 17 data. New swap and folding matches require operator references to raise concerns. No general edit distance. Invisible characters are escaped and their positions recorded.
- **Hidden characters:** thresholds are starting guesses, not tuned on real mail. At most 16 example positions are kept per field. Counts cover the whole field.
- **Sign-in links:** 512 links and eight `login_hint` values per link. Only the listed Google and Microsoft patterns. Requested permissions are not proof of granted access.
- **Hidden content:** inline `style` attributes only, up to 16 KiB each. No style sheets or computed visibility. Scripts are read as text, never run.
- **Reused passages:** five-word grams and windows of four, so shared runs of eight words or more are found. 16,000 UTF-16 units per body, 10 matches. Two texts only, no corpus. Footers match legitimately. FNV-1a hashes.

</details>

Resource limits and omitted work are recorded in coverage. The [analysis contract](docs/email-analysis.md#selection-and-limits) lists the budgets, priorities and recovery behavior.

<details>
<summary><b>The standards behind the checks</b></summary>

The specific standards each check relies on. This is not a claim of complete protocol conformance.

| Standard | Where it applies |
| --- | --- |
| [RFC 5322](https://www.rfc-editor.org/rfc/rfc5322.html), [RFC 2045](https://www.rfc-editor.org/rfc/rfc2045.html), [RFC 2046](https://www.rfc-editor.org/rfc/rfc2046.html) | Message and MIME structure |
| [RFC 6854](https://www.rfc-editor.org/rfc/rfc6854.html), [RFC 6532](https://www.rfc-editor.org/rfc/rfc6532.html) | Address groups and international addresses |
| [RFC 8601](https://www.rfc-editor.org/rfc/rfc8601.html) | Authentication-Results syntax, and the rule that the header's own name cannot prove who wrote it |
| [RFC 6376](https://www.rfc-editor.org/rfc/rfc6376.html) | DKIM tag syntax and duplicate-tag rejection |
| [RFC 7208](https://www.rfc-editor.org/rfc/rfc7208.html), [RFC 7489](https://www.rfc-editor.org/rfc/rfc7489.html), [RFC 9989](https://www.rfc-editor.org/rfc/rfc9989.html) | SPF and DMARC, read as inputs to interpret, not verified |
| [RFC 3986](https://www.rfc-editor.org/rfc/rfc3986.html), WHATWG HTML and URL | Link extraction and URL parsing |
| [RFC 7480](https://www.rfc-editor.org/rfc/rfc7480.html), [RFC 9082](https://www.rfc-editor.org/rfc/rfc9082.html), [RFC 9083](https://www.rfc-editor.org/rfc/rfc9083.html), [RFC 9224](https://www.rfc-editor.org/rfc/rfc9224.html) | RDAP transport, queries, responses and bootstrap |
| [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html), [RFC 9111](https://www.rfc-editor.org/rfc/rfc9111.html) | Safe retries and freshness of cached discovery data |
| [RFC 1035](https://www.rfc-editor.org/rfc/rfc1035.html) | DNS semantics. The Cloudflare JSON API has no RFC, and the docs say so. |
| [Unicode UTS #39](https://www.unicode.org/reports/tr39/), [UAX #15](https://www.unicode.org/reports/tr15/) | Confusable skeletons and normalization |
| ICANN gTLD RDAP Response Profile | Registrar abuse contact fields |
| [RFC 2142](https://www.rfc-editor.org/rfc/rfc2142.html) | Role mailboxes. The channel catalogue never invents an `abuse@` address. |

[Standards and reporting guidance](docs/standards-and-reporting.md) explains where each one stops applying.

</details>

## Borrowed from software that came before

- <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/paper-dark.svg" /><img src="assets/icons/paper.svg" width="22" height="22" alt="" /></picture> **[PILFER, WWW 2007](https://www.cs.cmu.edu/~tomasic/doc/2007/FetteSadehTomasicWWW2007.pdf):** Extract explicit email and URL features before classification. This informed the evidence-first approach; Angry Carp does not include PILFER’s trained classifier.

- <img src="assets/icons/rspamd.png" width="22" height="22" alt="" /> **Rspamd:** Separate findings from recommended actions, order prerequisite checks explicitly, and retain image and link roles. Track checks that did not run as well as those that produced findings. Its HTML walk shaped where text extraction ends a word, and its list of suspicious script words is ported with its Apache-2.0 licence.

- <img src="assets/icons/apache.svg" width="22" height="22" alt="" /> **Apache SpamAssassin:** Return results without rewriting the message, keep each analysis's state separate, and retain the HTML tag types behind URLs.

- <img src="assets/icons/thunderbird.svg" width="22" height="22" alt="" /> **Thunderbird DKIM Verifier extension, mailauth and Mox:** Isolate failures per header and test strict versus relaxed parsing. The 19 upstream test headers Angry Carp rejects also fail the extension's default strict mode.

- <img src="assets/icons/mailgun.svg" width="22" height="22" alt="" /> **Mailgun Talon:** Use the `gmail_quote` marker to help identify quoted replies. Retain the quoted text and report which lookups covered it.

- <img src="assets/icons/googlechrome.svg" width="22" height="22" alt="" /> **Chrome's IDN display policy:** Use published script and confusable-name checks as a reference for domain comparisons.

- <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/paper-dark.svg" /><img src="assets/icons/paper.svg" width="22" height="22" alt="" /></picture> **Microsoft Sentinel:** Two published detection rules shaped the Microsoft sign-in check: which Microsoft links ask a user to approve an app, and which requested permissions are risky (mailbox access and `offline_access`, matched by exact name). Angry Carp checks the link itself, so it sees what an app asks for, not what was granted.

- <a href="https://github.com/elceef/dnstwist"><img src="assets/icons/dnstwist.png" width="110" alt="dnstwist" /></a> **and combosquatting research:** Compare suspicious spellings and brand-plus-word names without waiting for a blocklist entry. Apply those comparisons to the domain supplied in the email.

- <img src="assets/icons/metamask.svg" width="22" height="22" alt="" /> **MetaMask eth-phishing-detect:** Research into local list matching helped distinguish reported threats from brand references. The detector and lists remain research references, not installed dependencies.

- <img src="assets/icons/cortex.png" width="22" height="22" alt="" /> **Cortex (TheHive):** Render structured judgments separately from the model's reasoning.

- <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/paper-dark.svg" /><img src="assets/icons/paper.svg" width="22" height="22" alt="" /></picture> **Sublime Security's open detection rules:** The offline rule engine reads rules written in Sublime's MQL language and runs them unchanged on your machine, with their MIT licence. It supports a subset of the language so far.

- <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/paper-dark.svg" /><img src="assets/icons/paper.svg" width="22" height="22" alt="" /></picture> **in-toto:** Use file hashes to bind a report to the exact analysis, preparation record and draft. A changed artifact must not silently inherit an earlier check.

- <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/anthropic-dark.svg" /><img src="assets/icons/anthropic.svg" width="22" height="22" alt="" /></picture> **Anthropic, “Building effective agents”:** Use a fixed workflow for routing and rendering, with model judgment where interpretation is needed.

The scanner precedents, header-reader inspection, [structured assessment decision](docs/adr/0016-render-recorded-assessment-evidence.md) and [report-binding decision](docs/adr/0015-attribute-host-report-research.md) record the sources and trade-offs. Further comparisons and experiments are in the [research index](docs/README.md).

## Reporting

**Dismantle the campaign, one provider at a time.**

A phishing operation depends on domains, hosted pages and sending accounts. Angry Carp helps build a case for the providers who control those resources. The goal is to get the infrastructure taken down and disrupt the campaign. You review and send the reports. Providers decide what to remove or suspend.

**Working today.** A reviewed [channel catalogue](reporting-channels.md) lists verified intake routes by role: Amazon SES for email delivery, Resend as a sending platform, Cloudflare for reverse proxy, DNS and registrar, and the registrars Trustname and Hostinger. Other registrars are reached through the abuse contact in their RDAP record. For everything else the analysis records a gap rather than guessing an address.

<p>
<a href="reporting-channels.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/aws-dark.svg" /><img src="assets/icons/aws.svg" width="26" height="26" alt="" /></picture> Amazon SES</a> &nbsp;&nbsp;
<a href="reporting-channels.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/resend-dark.svg" /><img src="assets/icons/resend.svg" width="26" height="26" alt="" /></picture> Resend</a> &nbsp;&nbsp;
<a href="reporting-channels.md"><img src="assets/icons/cloudflare.svg" width="26" height="26" alt="" /> Cloudflare</a> &nbsp;&nbsp;
<a href="reporting-channels.md"><img src="assets/icons/hostinger.svg" width="26" height="26" alt="" /> Hostinger</a> &nbsp;&nbsp;
<a href="reporting-channels.md">Trustname</a>
</p>

The `report` command prepares a report in four steps. It never sends anything.

1. **Describe the report.** Say who you are reporting to, in what role, about which resource, alleging what and asking for what. `report start` checks it and links it to the analysis.
2. **Research and draft.** Your AI researches the allegation, the provider's relationship to the resource and its current intake route, then writes the draft.
3. **Check.** `report check` holds the report if the files don't match the analysis, the destination is one of the suspicious hosts, a source is off the permitted list, or a check is unsupported. It then prints "Nothing is approved or sent." and exits with code 3.
4. **Review and send.** The checker confirms consistency, not truth. You judge whether the research and allegations hold, and you send it.

```sh
npm --silent run report -- start request.json --analysis example.analysis.json --output preparation.json
npm --silent run report -- check preparation.json research.json draft.json --analysis example.analysis.json
```

The [preparation guide](docs/report-preparation.md) documents every field.

**Planned.** <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/netcraft-dark.svg" /><img src="assets/icons/netcraft.svg" width="20" height="20" alt="" /></picture> Submitting phishing URLs to Netcraft's threat feed automatically, with personal data stripped from each URL first. The broader reporting workflow also includes sending with per-report approval, follow-up after seven days, stalled-destination tracking, an escalation dossier for ICANN Compliance, and a SQLite case store for originals, assessments and provider outcomes.

The outcome to look for is a provider confirming that it removed a phishing page, suspended a domain or disabled an abusive sending account. Keep that reply and the specific action it describes. A receipt acknowledgement records delivery only.

## Rules the carp lives by

- **Leave suspicious links unopened.** Inspect the references without visiting the page or loading its images.
- **Preserve the original.** Keep the complete email unchanged, private and outside Git.
- **Run checks before AI assessment.** Record the evidence and missing checks before asking a model to interpret them.
- **Skip unnecessary inference.** Flue stops when applicable checks finish without concerns or important gaps.
- **Keep facts separate from judgment.** Display recorded evidence separately from the model's conclusion. Derive provider roles from evidence.
- **Keep sending under your control.** A phishing assessment is not approval to send a report.
- **Use published reporting routes.** Keep contacts dated and source-backed. Never invent an abuse address.
- **Keep the playbooks portable.** Use them with any agent, independently of Flue and the TypeScript code.

The [decision records](docs/adr/) explain the implementation choices and alternatives.

<details>
<summary><b>Reference data and licences</b></summary>

| Data | Source | Licence | Notes |
| --- | --- | --- | --- |
| Brand directory | 2FA Directory snapshot, 2,570 services, pinned in `core/reference-data/2fa-directory/` | MIT | Loader checks SHA-256 and schema. The GPG signature check is manual. Updates are manual. |
| Public Suffix List | via `tldts` | MIT | Where a registrable domain starts |
| Unicode confusables | via `@moderation-api/unicode-spoofing`, Unicode 17 | MIT | Skeletons and primary script |
| Reporting channels | `core/src/reporting/channels.ts`, each record dated | Project | Regenerate with `npm run reporting:generate`, check drift with `npm run reporting:check` |

Threat feeds (HaGeZi, OpenPhish, URLhaus) and the MetaMask phishing list were evaluated and remain proposals. A directory listing, a threat-feed hit and a service association mean different things, and the design keeps them distinguishable.

</details>

## What is not built yet

- Mailbox cleanup: label suspected phishing and offer opt-in automatic removal from your inbox. Automatic deletion is planned, with deletion rules and evidence retention still to be designed.
- Automatic spam filtering and mailbox monitoring through Flue or other integrations. Detection rules and mailbox actions still need design and evaluation. For now, export the `.eml` yourself or use your AI host's existing connector.
- Sending reports and the approval step.
- The SQLite case store. Today the state is `evidence/emails/` plus the Flue conversation database.
- Fresh SPF, DKIM or DMARC verification. Claims are read, not checked.
- Attachment scanning, page scanning and official-site verification.
- Seeing behind trusted sign-in links. Angry Carp notes recognised Google single sign-on and Microsoft app-approval links, but does not resolve the configured destination or verify who owns the app.
- Campaign linking across stored mail. Eclat, MinHash and CUSUM are researched, not implemented.
- ARF and IODEF export. The abuse-report formats ([RFC 5965](https://www.rfc-editor.org/rfc/rfc5965.html), [RFC 6650](https://www.rfc-editor.org/rfc/rfc6650.html), [RFC 6590](https://www.rfc-editor.org/rfc/rfc6590.html)) and incident formats ([RFC 7970](https://www.rfc-editor.org/rfc/rfc7970.html), with phishing extensions in [RFC 5901](https://www.rfc-editor.org/rfc/rfc5901.html)) are studied, not implemented.
- Calibrated routing. The benchmark counts catches, but the routing policy has not been tuned against it.

## FAQ

**Do I need an OpenAI or Anthropic account?**
No. The checks never call a model. Only the optional Flue command does, and it uses your ChatGPT subscription through a browser login, not an API key.

**Will it open the phishing link?**
No. Links are read as text. Angry Carp asks DNS and domain registries about the names in them, but never loads the page or its images.

**Does "no concerns" mean the email is safe?**
No. It means none of the implemented checks found a warning sign. A well-made phishing email can pass every one of them, so treat it as the absence of evidence, not a verdict.

**Will it send a report or delete mail without me?**
No. It prepares and checks reports to providers, and you send them. Mailbox changes stay with you or your agent.

**How long does a check take?**
Under a minute for the checks themselves. Parsing is instant, and DNS and registry lookups share a 45-second limit. The optional AI step adds the model's time.

**Does it work with Outlook or other mail?**
Yes, if your mail app can save the original message as an `.eml` file: Outlook on the web, Apple Mail, Thunderbird and Fastmail all can. Outlook desktop's `.msg` format is not supported. Gmail also works through Codex's connector.

**Does it send anything anywhere?**
Only what the checks need: domain names and IP addresses go to DNS and domain registries. If you use the optional AI step, the evidence you selected and the email text you cleaned up go to the model. See [what leaves your machine](#what-leaves-your-machine) for details, including other AI hosts.

**Can I use it without the code?**
Yes. `phishing-triage.md` and `provider-abuse-reporting.md` work as plain instructions for any assistant that reads documents. Use the host's own tools, or supply recorded lookup results alongside the message.

**Can it clean up my inbox automatically?**
Not yet. Mailbox labels and opt-in automatic deletion are planned. Today, Angry Carp analyzes the email and leaves mailbox changes to you or your agent.

**Why is it called Angry Carp?**
Because "anti-phishing tool" is what everyone else is called, and because the carp has had enough. Carp are also famously hard to kill, which is the right attitude for chasing registrars.

<details>
<summary><b>Repository layout</b></summary>

| Path | Owns |
| --- | --- |
| `core/` | `@angry-carp/core`: every check, formatter and schema. No Flue or Pi dependency. |
| `cli/` | `analyze`, `extract:links` and `report`. Depends only on the library. |
| `flue/` | Flue bindings, ChatGPT authentication and conversation storage. |
| `phishing-triage.md` | The assessment playbook, portable to any agent. |
| `provider-abuse-reporting.md` | The report-preparation playbook. |
| `reporting-channels.md` | Generated channel reference. |
| `docs/` | Guides, decision records, research notes and the planning map. |
| `evidence/` | Your originals and prepared files. Ignored by Git; CLI-created JSON uses mode `0600`. Protect files you place here yourself. |
| `experiments/` | Rust and C++ probes for mailbox export, SQLite recovery and Unicode confusables. |

</details>

## Development tools

<p>
  <a href="https://www.typescriptlang.org/"><img src="assets/icons/typescript.svg" width="26" height="26" alt="" /> TypeScript</a>
  &nbsp; · &nbsp;
  <a href="https://oxc.rs/docs/guide/usage/linter"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/oxc-dark.svg" /><img src="assets/icons/oxc.svg" width="26" height="26" alt="" /></picture> Oxlint</a>
  &nbsp; · &nbsp;
  <a href="https://github.com/vercel-labs/konsistent"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/vercel-dark.svg" /><img src="assets/icons/vercel.svg" width="26" height="26" alt="" /></picture> Konsistent by Vercel Labs</a>
</p>

Strict types, code linting and checked repository conventions. Run `npm run check:types` and `npm run lint` before submitting changes.

<details>
<summary><b>Development commands</b></summary>

```sh
npm ci                 # install all workspaces and build the library and CLI
npm test               # build, then workspace tests; cross-language tests require Go
npm run check:types    # build, then tsc --noEmit in every workspace
npm run lint           # Oxlint code checks, then Konsistent file conventions
npm run brands:check   # verify the brand directory snapshot
npm run mql:build   # build the standalone MQL subset engine (requires Go)
npm run mql:test    # test the Go engine with the race detector
npm run mql:check   # run Go vet on the engine
```

The root lockfile records dependency versions for `npm ci`. Parser and comparison packages use exact manifest pins; Flue currently uses a version range. MIME, header and URL parsers handle message syntax, while Valibot validates structured inputs and lookup responses at their boundaries.

TypeScript follows the [style guide](docs/typescript-style.md). [AGENTS.md](AGENTS.md) holds the rules for coding agents working on this repository. CodeRabbit reviews use [.coderabbit.yaml](.coderabbit.yaml); run `coderabbit review --uncommitted --include-untracked` locally.

The [MQL subset engine](mql/README.md) is a separate Go library and CLI using CEL-Go. It imports original Sublime rules and evaluates explicit evidence JSON. The analyzer can run it with explicitly configured local rules; results remain separate from warning policy. The linked guide covers the CLI options and evidence-mapping limitations.

</details>

## Read more

- [Documentation index](docs/README.md)
- [Email analysis contract](docs/email-analysis.md) and the [CLI guide](cli/README.md)
- [Domain lookalikes](docs/domain-lookalikes.md), [brand references](docs/brand-references.md), [shared passages](docs/text-reuse.md), [email links](docs/email-links.md)
- [Report preparation](docs/report-preparation.md) and the [reporting catalogue](docs/reporting-catalogue.md)
- [Standards and reporting guidance](docs/standards-and-reporting.md)
- [Domain glossary](CONTEXT.md)

---

<div align="center">
<em>The carp is not done. <a href="#try-it">Bring it an email.</a></em>
</div>
