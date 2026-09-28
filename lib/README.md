# Reusable checks

`@angry-carp/checks` provides the reusable checks and reporting-channel lookup used by the Flue agent, with no Flue or Pi dependency. Call the functions directly; they do not require a model, subscription, or HTTP service. Checks return observations; the channel lookup returns reviewed references. Neither assigns a phishing verdict.

## Use a module

Install from the repository root with Node.js 24 and `npm ci`. This builds JavaScript and type declarations in `lib/dist/` and links the workspace package. Import the module you need:

| Import | Function and input schema | I/O |
| --- | --- | --- |
| `@angry-carp/checks/email-analysis/output` | `formatAnalysis(result)`, `analysisForModel(result)`, `assessmentPacket(result)`, `formatSavedAssessment(packet, selection)` | None |
| `@angry-carp/checks/node/read-input` | `readInput(path, maxBytes)` | Bounded regular-file read in Node |
| `@angry-carp/checks/email-analysis` | `analyzeEmail(bytes, { directory, network, referenceDomains, sourceNotes, signal })` | Bounded Node MIME analysis plus public DNS/RDAP |
| `@angry-carp/checks/brands` | `buildBrandDirectory(json, metadata)`, then `directory.lookup(query)`; `brandQuerySchema` | None |
| `@angry-carp/checks/brands/local` | `loadBrandDirectory(directoryUrl?)` | Reads public snapshot files in Node |
| `@angry-carp/checks/lookalikes` | `compareDomains(input)`; `domainComparisonSchema` | None; uses Node IDNA |
| `@angry-carp/checks/dns` | `lookupDns(query, { network, signal })`; `dnsQuerySchema` | Public DNS resolver |
| `@angry-carp/checks/rdap` | `lookupRdap(domain, { network, signal, bootstrap })`; `domainSchema`, `createRdapBootstrap(signal, network)` | IANA bootstrap and registry RDAP |
| `@angry-carp/checks/ip-rdap` | `lookupIpRdap(address, { network, signal, bootstrap })`; `ipAddressSchema` | IANA address bootstrap and registry RDAP |
| `@angry-carp/checks/reporting` | `findReportingChannels(query)`; `reportingQuerySchema`, `reportingBatchSchema` | None |
| `@angry-carp/checks/reporting/preparation` | `startReportPreparation(request, analysisBytes)`, `checkReportPreparation({ preparation, analysis, research, draft })`, `reportDigest(bytes)`; exported request/preparation/research/draft schemas | No I/O; hashes bytes with Web Crypto |
| `@angry-carp/checks/text-reuse` | `findSharedPassages(input)`; `passageComparisonSchema` | None |
| `@angry-carp/checks/email-links` | `extractEmailLinks(html)`, `summarizeEmailLinks(result)`; extraction validates string and byte limit internally | None |

`analysisForModel` selects deception evidence and coverage for assessment. Provider candidates, channel references and IP network records remain in the complete result and deterministic display, outside that projection. It is not a report-preparation interface or general-purpose anonymizer.

`assessmentPacket` adds a format version and selectable recorded evidence to that same projection. It supplies no body or `reviewed_text` record. `formatSavedAssessment` validates the consumed packet fields and selection, then reuses the shared renderer. It neither repeats analysis nor authenticates caller-retained files. Shared assessment instructions are packaged at `@angry-carp/checks/assessment-instructions`, a Markdown asset resolved with `import.meta.resolve` and read by the host. [The CLI guide](../cli/README.md#use-an-existing-agent) describes the external-agent path.

Report preparation validates caller-supplied records at its function boundary. It binds exact bytes and returns readiness for operator review or explicit hold reasons. Host research remains attributed and unverified; the functions neither fetch sources nor authorize sending. See [the workflow and limits](../docs/report-preparation.md).

For several RDAP calls in one bounded operation, create one `bootstrap = createRdapBootstrap(ownerSignal, network)` and pass it in both lookup functions' options. The owner signal cancels shared discovery requests; each lookup's signal cancels only its wait and registry request. The analyzer does this automatically. Without a supplied loader, a standalone lookup owns its discovery request. All lookup callers must explicitly supply `network: { dns, rdap, ipRdap }`; no permission defaults are supplied. Denied transport attempts return `unavailable: permission_denied` without sending a request. The analyzer plans intentional denials as `skipped: offline` and records `lookupPermission`. See [the analysis contract](../docs/email-analysis.md#lookup-permission).

Discovery reuse is memory-only, limited to fresh validated responses, with no stale fallback or disk storage. The complete RDAP result records `discovery` with its source URL and original retrieval time, or `null` when discovery did not validate. Registry `retrievedAt` remains separate. See [the cache and diagnostic contract](../docs/email-analysis.md#rdap-discovery-and-failures).

Parse external input with the corresponding schema before calling a function. The schemas deliberately differ: a DNS selector name, a registered domain, and a Unicode comparison input are not interchangeable. This example runs locally after installation:

```js
import * as v from 'valibot';
import { brandQuerySchema } from '@angry-carp/checks/brands';
import { loadBrandDirectory } from '@angry-carp/checks/brands/local';

const directory = await loadBrandDirectory();
const query = v.parse(brandQuerySchema, { kind: 'name', value: 'Google Cloud' });
const result = directory.lookup(query);
console.log(result.matches);
```

A separate application using this example declares both `@angry-carp/checks` and Valibot as dependencies. The package is private and is not published. `npm pack --workspace @angry-carp/checks --pack-destination /tmp` builds a local installable archive containing JavaScript, declarations, and public reference data. Source tests and agent files are excluded from the archive.

## Build and verify

From the repository root:

```sh
npm run build
npm test
npm run check:types
npm --silent run brands:check
```

The test and typecheck commands build first, then run all workspaces. Direct `npm test --workspace @angry-carp/checks` runs the library tests only. Flue's `pretriage` command rebuilds the library before an assessment so source edits are reflected in the run. Consumers import compiled exports; after editing the library, rebuild before calling those exports from another entry point.

Use root test/typecheck commands for a clean checkout. Direct CLI/agent workspace checks require a current root build; they intentionally do not rebuild dependencies on every invocation.

`analysisForModel` applies Angry Carp's disclosure policy, not a general-purpose summarizer or anonymizer. It excludes email bodies, raw headers and extracted URL paths, while retaining selected hostnames and provider text that can contain identifiers. Explicitly reviewed source notes are a separate disclosure input: their claim and full source URL are retained. A caller must review whether that policy suits its recipient; the function neither authorizes disclosure nor sends anything. Reviewed email text is supplied separately by the caller.

## Data and runtime boundaries

The public [2FA Directory snapshot](reference-data/2fa-directory/source.json), signature, public key, and licence live under `lib/reference-data/2fa-directory/`. The local loader works from both source and compiled locations. It verifies checksum and schema; signature verification remains the separate [maintenance procedure](../docs/updating-reference-data.md). It runs during trusted setup, never as a model-callable file loader.

The library does not load agent credentials or conversation storage on its own. The Node file reader accepts a caller-supplied path and must stay in trusted acquisition code, never a model-facing file tool. DNS and RDAP make the public requests described above; they do not visit candidate websites. Text comparison processes the strings supplied by its caller and does not redact them. A caller must establish disclosure and storage rules before accepting private email evidence. A workspace package is not a process sandbox.

The directory and text-reuse cores use standard JavaScript and Valibot. [HTML link extraction](../docs/email-links.md) also uses parse5. Domain comparison uses `node:url`, the pinned Unicode data package, and `tldts`. Workers execution has not been verified; keep local file loading separate when choosing another host.

See [reporting channels](../docs/reporting-catalogue.md), [brand lookup](../docs/brand-references.md), [domain lookalikes](../docs/domain-lookalikes.md), [Winnowing](../docs/text-reuse.md), and [ADR 0008](../docs/adr/0008-extract-reusable-checks.md) for semantics and design choices.

See [email analysis](../docs/email-analysis.md) for the composing API, private result, automatic lookup budgets, parser limits and separate model disclosure. Its Node MIME adapter is not verified for Workers. Other exports remain independently callable.

The standalone [CLI](../cli/README.md) and [Flue integration](../agent/README.md) are separate consumers. [ADR 0012](../docs/adr/0012-separate-cli-from-flue.md) records their dependency ownership.

The analyzer returns an attention/coverage route as documented in [ADR 0013](../docs/adr/0013-route-assessment-by-concerns-and-coverage.md). No model is called by this package. The standalone CLI reports the route; Flue performs required assessments with reviewed input.

`email-analysis/output` also exports the structured assessment schema, selectable evidence records and their renderer. Model selections do not supply factual prose; the renderer resolves IDs against the caller's analysis. See [ADR 0016](../docs/adr/0016-render-recorded-assessment-evidence.md) for disclosure and failure behavior.

## Imported rule evaluation

`analyzeEmail(bytes, { directory, network, mql: { evaluate, direction } })` can
run an explicitly configured local rule evaluator after extraction. The Node
export `@angry-carp/checks/node/evaluate-mql` provides
`createMqlEvaluator({ executable, rulesDirectory, revision })`. Direction is
`inbound`, `outbound`, or `unknown`; use `unknown` without an acquisition assertion.

The analyzer returns `mqlEvaluation` separately from findings and routing.
The optional process consumes versioned evidence and produces validated outcomes.
`analysisForModel` and `formatAnalysis` disclose counts, not private rule reports.
See the [engine contract](../mql/README.md) for mapping limits and examples.
