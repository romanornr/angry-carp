# MQL subset engine

This Go library and CLI import a documented subset of Sublime's Message Query
Language and execute it with CEL-Go. The engine consumes explicit evidence JSON.
It does not read EML, use the network, assign warning levels, or send reports.
Angry Carp's TypeScript analyzer can invoke it through an explicitly configured
local process. Results remain separate from warning policy.

The importer preserves source MQL, rule IDs, source revision, and path. It rejects
a whole rule when any clause is unsupported. CEL's expression tree is an internal build artifact; the translator constructs
it with CEL-Go's AST APIs instead of generating and reparsing CEL text. There is no second rule collection to edit.

## Run the example

Run `npm run mql:rules` from the repository root before examples, direct tests or benchmarks.
From this directory with Go 1.23 or later:

```sh
go run ./cmd/mql-engine import \
  --rules testdata/upstream \
  --revision 1f95e6d8e2f3153707b451812502741acbb4fe9b

go run ./cmd/mql-engine evaluate \
  --rules testdata/upstream \
  --revision 1f95e6d8e2f3153707b451812502741acbb4fe9b \
  < testdata/example-message.json
```

The second command imports six complete rules. The repeated-redirect rule matches
the synthetic link and identifies `message/body/link0` as its witness. The other
five rules do not match. This example is synthetic evidence, not a phishing claim.

`--rules` reads `.yml` and `.yaml` files recursively in deterministic path order.
The report includes supported rules, their computed requirements, and rejected
files with diagnostics. `--revision` records caller-supplied provenance; it does
not verify Git history. Digests cover the original YAML, except oversized documents
whose digest is not computed. The CLI exits with status 2 on invalid arguments,
invalid evidence, duplicate supported IDs, or acquisition failure. Unsupported
rules and incomplete evaluations remain structured report entries.

`coverage` writes a separate report: per rule, its import status, the parser's first
blocker, what it references and which features this engine lacks for it, plus a summary:

```sh
go run ./cmd/mql-engine coverage --rules path/to/sublime-rules/detection-rules --revision ba89962
```

Needs come from MQL tokens, so they are read even from rules the grammar rejects:
called functions, field paths, `$` lists, and text the lexer skipped. Skipped text is
named as a documented construct when unambiguous, such as `>=` as a comparison, `in~`
as case-insensitive membership and `2 of (...)` as a quorum. Capabilities flag
function families needing more than the message fields: model inference, profile
data, network lookups, file processing, attachments and named lists. Family matching
is a heuristic over names, not a claim about where computation runs.

Gaps are what this engine lacks for a rule, one entry per feature, such as
`construct:comparison` or `field:subject.base`. The summary counts rules without
capability gaps that one feature, or one pair, would complete. The parser's first
blocker is kept for display, but it hides later blockers, so completions are the
better planning signal. All of this is a lexical prediction. Re-importing after a
change is the proof. `prediction_misses` counts supported rules with predicted gaps
and rejected rules without any, so drift in the prediction shows. A document that
cannot be read reports `scan_error` and is never counted as needing nothing.

Only individual detection rules are evaluated. Global simulation exclusions are
not applied, and the report states that policy. A `type: exclusion` document is
rejected explicitly. The Go engine does not download rules or authenticate them.
The standalone analyze command can acquire verified pinned rules before invoking it.

## Supported language

| Construct | Supported behavior |
| --- | --- |
| Literals | `true`, `false`, `null`, nonnegative int64 literals, MQL-escaped double-quoted strings, and raw single-quoted strings with doubled apostrophes |
| Logic | `and`, `or`, `not`, and parentheses, preserving MQL's three-valued truth tables |
| Comparisons | String, integer, or boolean `==` and `!=`; integer `<=`; comparisons involving null return null |
| Membership | String `in` and `not in` a tuple of at least two literal strings |
| Absence | `is null` and `is not null` for supported scalars and `body.links` |
| Iteration | `any` over `body.links` or computed string arrays; nested string scopes retain absolute root-field access |
| Collections | `keys` and `values` over decoded-query maps, `flatten` over arrays of string arrays, and collection `length` |
| Strings | `strings.contains`, `strings.icontains`, `strings.ends_with`; `strings.scan_base64` with default options only |
| Regex | `regex.imatch` for full-string matching and `regex.icontains` for substring matching, both case-insensitive Go RE2 |

String and regex functions take one source and 1 to 32 patterns. Any matching
non-null pattern succeeds. An absent source or an entirely null pattern list
produces null. `strings.icontains` also accepts supported string field expressions
as patterns; other functions still require literal string or null patterns.
Dynamic substring values are literal data, not executable regular expressions.
Unavailable pattern evidence produces incomplete just as unavailable source
evidence does. Present dynamic patterns exceeding 1,024 bytes produce an evaluation
error unless another pattern already matched. Their compilation and matching count toward the cost budget
of the pass that runs them, with a per-call work guard.
Case-insensitive matching uses Go RE2's Unicode case folding. Exact parity with
Sublime's undocumented Unicode edge cases has not been independently established.

Double-quoted strings accept `\r`, `\n`, `\t`, `\'`, `\"`, `\\`, and
`\u{...}` with two to eight hex digits representing a nonzero Unicode scalar.
JSON-only forms such as `\u0041`, `\b`, `\f`, and `\/` are rejected. This
corrects the earlier, unreleased JSON-based decoder. Raw single-quoted strings
retain backslashes literally. The [grammar](internal/syntax/MQL.g4) defines
the supported syntax; the translator separately checks functions and fields.

Dollar lists, arithmetic, other functions, nested link iterators, parent-scope references, and undeclared
fields are rejected, including in branches that would not execute. This is a
capability-based subset, not a filename allowlist. Invalid YAML and unsupported
MQL have different diagnostic codes. `unsupported_syntax` covers malformed input
and syntax outside this grammar; `unsupported_rule` covers unsupported semantics.
Parser budget failures use `resource_limit`. MQL diagnostics use a zero-based UTF-8 byte
offset and one-based line and Unicode column within the `source` string.

The compatibility tests follow [Sublime's documented null behavior](https://docs.sublime.security/docs/null-handling),
[string functions](https://docs.sublime.security/docs/strings-module), and
[regex functions](https://docs.sublime.security/docs/regex-module).
The unchanged WordPress recipient rule in the [fixture manifest](testdata/wordpress/rules.json)
now imports completely. Its 24 synthetic EML fixtures agree with Sublime's public
analysis API through the actual TypeScript-to-Go pipeline. Another 117 synthetic
cases check the default Base64 scanner.
These finite reference tests do not establish universal extraction equivalence.

The scanner uses Go's standard Base64 decoder and independently implemented
candidate selection. It recognizes runs beginning with at least six alphabet
characters, standard padding, and adjacent LF or CRLF continuations. When a
joined candidate fails decoding or text validation, lines are tried separately.
Invalid UTF-8 and decoded NUL-containing strings are excluded. An empty result
is an empty string array, which has the same supported any/length behavior as
upstream's null or empty-array representations. Array null tests remain rejected.
Scanner input is bounded to 16 KiB and output to 512 strings. Runtime work is
charged to the shared CEL budget. Named or non-default scanner options are rejected.

For supported dynamic collections, `any` returns false on absent/empty input
and ignores null predicate results. Actual API checks corrected the earlier
local assumption that those cases must propagate null. Ordinary scalar logic
still preserves null.

## Evidence protocol version 1

The message contains `version: 1` and a `fields` object. Supported root paths are:

- `type.inbound`, a boolean established by acquisition context.
- `sender.display_name`, a string.
- `sender.email.domain.domain`, a string.
- `sender.email.domain.root_domain`, a string.
- `body.links`, an array of link records.
- `recipients.to[0].email.email`, the first To recipient address as a string.
- `recipients.to[0].email.domain.valid`, an explicitly supplied boolean.

Only literal index zero on those two recipient paths is supported. This is not
general array indexing. The adapter supplies these fields only when its first-To
extraction is supported; otherwise it records unavailable evidence.

Each field has exactly one of three states:

```json
{"state":"present","value":"Example sender","evidence_ids":["message/from"]}
{"state":"absent","evidence_ids":["message/from"]}
{"state":"unavailable","reason":"address_parse_failed"}
```

Present fields require a non-null value of the declared type. Absent fields omit
the value and mean that extraction established absence. Both carry 1 to 16 source
IDs. Unavailable fields carry a reason and omit value and IDs. A missing field
entry means unavailable, not absent. Unknown paths, duplicate JSON keys, and
contradictory states are rejected.

Each link has a unique `evidence_id` and a `fields` object containing any of
`href_url.url`, `href_url.path`, `href_url.fragment`, and `href_url.domain.domain`. These are nullable
string fields using the same states. A link field can inherit its enclosing link's
evidence ID. See [the runnable example](testdata/example-message.json).

A link can also supply `href_url.query_params_decoded`. Its present wire value
is an array of `{"key":"x","values":["one","two"]}` records. Unique keys
become a typed CEL map; repeated values stay in one key's array. Duplicate key
records are rejected. There are at most 512 keys and 512 values in total per
link, with 16 KiB string limits. The record encoding keeps arbitrary query keys
separate from protocol field names. An absent map retains absence through keys,
values, and flatten; collection length is zero. Null tests on these new map and
array types remain unsupported. The any/length behavior of these cases is checked against the upstream API.

The EML adapter emits decoded fragments and query maps. Explicit unavailable
fields remain incomplete; the engine never substitutes a failed parse with an
empty map. Nested string-loop matches contribute to the enclosing link witness.

The caller owns URL parsing, domain normalization, registrable-domain semantics,
and evidence provenance. The engine never assumes an arbitrary EML is inbound.
Supplying MQL-shaped fields does not by itself prove extraction equivalence.

## Results and explanation

Each result has a rule ID, revision, kind, and kind-specific details:

| Kind | Meaning |
| --- | --- |
| `match` | The predicate is true. Details contain input evidence references, quantified link witnesses and `witnesses_complete`. |
| `no_match` | The predicate is false. This does not establish legitimate mail. |
| `null` | Evaluation completed with MQL null. |
| `incomplete` | A referenced input was unavailable. Details identify fields and reasons. |
| `evaluation_error` | Evaluation, cancellation, or a work budget failed. |

Before evaluation, this version requires all referenced fields to be available,
including the referenced fields of every link. Even an otherwise irrelevant branch
can therefore yield `incomplete` while the message allowance remains open.
This conservative precondition is separate from MQL null and is part of this
version's contract.
Cancellation is checked first, then message exhaustion, then evidence availability.
An exhausted rule returns `evaluation_error` with `message_cost_limit`, even if
its evidence is missing or its predicate is a constant.

Matched results distinguish input references from witnesses. A witness lists links
whose quantified predicate is true and the MQL byte offset of that quantifier.
It is not a claim that those links form a minimal proof of the entire rule. A
pure explanation pass uses the same immutable input with its own phase allowance, and
explanation never changes a decided match. It can evaluate branches the decision
skipped, so it can fail where the decision did not. Then the match stands with
`witnesses_complete: false`, no witnesses, and `witness_failure` set to `cost_limit`,
`message_cost_limit`, `input_limit`, `deadline`, `cancelled`, or `internal`.
Missing witnesses then mean "not explained", not "no links involved". Predicate functions do not mutate evidence.

## Library and checks

The public entry points are `mql.ParseRule`, `evaluator.Compile`, `evaluator.DecodeEvidence`, and
`Program.Evaluate`. Evaluate takes the message's remaining allowance and returns
what is left: start each message with `MessageCostLimit` and pass the result to
the next rule. `-1` means the allowance is closed. A compiled program is reusable
across concurrent evaluations.
Messages have private validated storage. `Result.Outcome()` exposes separate
concrete Go variants; JSON serialization derives the kind from the variant.

```sh
go test -race ./...
go vet ./...
gopls check *.go cmd/mql-engine/*.go
go build -o /tmp/mql-engine ./cmd/mql-engine
```

The library limits MQL to 16 KiB, 2,048 tokens, and depth 64. YAML documents are
limited to 128 KiB. Each generated CEL tree is limited to 16,384 nodes.
Evidence is limited to 1 MiB, with 256 KiB strings and 512 links. Decoded query
keys and values and base64 scanner input keep 16 KiB limits. The TypeScript
projection marks an oversized string unavailable with `engine_string_limit` and
never truncates it.

Regex patterns are limited to 1,024 bytes and 4,096 compiled instructions.
Decision and explanation each have 100 million units, and a custom pattern call
over that is refused before matching. All rules on one message share
`MessageCostLimit`, one billion units, as Kubernetes shares one budget per object.
Every CEL evaluation is charged before its result or error is used, including
work refused before matching. A rule whose cost exceeds what remains fails with
`message_cost_limit`, even if it matched, and so does every rule after it. The
check runs after each program returns, so one rule can overshoot the total.
A match whose explanation runs out stays a match, without witnesses.

The CLI evaluates rules in `filepath.WalkDir` order, so path names decide which
rules are skipped once the total runs out. It still imports every later rule and
reports one result for each.

Preparation, decision, and explanation share a two-second deadline per rule.
Go regex calls cannot be interrupted mid-call. The CLI limits packs to 2,048
files and has a 30-second deadline, and the TypeScript caller kills it after 35
seconds. Past the CLI deadline no report is written, and the caller reports
`process_failure`. Cancellation stops waiting for stdin and is checked between
rule operations. These controls are not a process memory sandbox.

## Regenerate the parser

Normal builds use the checked-in Go files and do not require Java. Maintainers
changing `internal/syntax/MQL.g4` need Java and the official
[ANTLR 4.13.1 complete JAR](https://www.antlr.org/download/antlr-4.13.1-complete.jar).
Set its absolute path and regenerate from this directory:

```sh
ANTLR_JAR=/absolute/path/antlr-4.13.1-complete.jar go generate ./internal/syntax
go test -race ./...
go vet ./...
```

Generation checks the JAR's SHA-256 before executing it and makes no network
requests. The generator and Go runtime are pinned to 4.13.1, matching CEL-Go's
runtime dependency. The script moves ANTLR's generated unreachable label-use
jumps before their target labels so `go vet` can check every package. It then
formats the generated files. Edit the grammar and script, never generated Go.

See [ADR 0022](../docs/adr/0022-generate-mql-parser-with-antlr.md) for the choice
over Participle. ANTLR supplies parsing machinery; the grammar and MQL-to-CEL
semantics still belong to this project.

## Analyze an EML with local rules

From the repository root, build the development binary and CLI:

```sh
npm run mql:build
npm run build
node cli/dist/main.js analyze /path/to/message.eml --offline \
  --mql-engine .scratch/bin/mql-engine \
  --mql-rules mql/testdata/upstream \
  --mql-revision 1f95e6d8e2f3153707b451812502741acbb4fe9b \
  --direction inbound --json /path/to/new-private-analysis.json
```

The six fixture rules illustrate the integration; they are not a recommended
production detection pack. The binary is trusted local software. Neither the
command nor the library adapter installs software. The command downloads pinned
rules when explicit rule options are absent. Go is
required to build from source and run the cross-language development tests,
but not to execute a previously built binary.

`--mql-engine` alone fetches the pinned Sublime commit over Git HTTPS on a cache miss.
`--offline` requires that pack to be cached. Both `--mql-rules` and
`--mql-revision` together bypass the rule cache and download. Other lookups still
require `--offline` to disable them. Each cache hit checks the rule files against
their recorded Git blob IDs. The engine determines which rules it supports.
Direction is an explicit operator assertion. Omitting it leaves `type.inbound` unavailable; headers cannot
supply it. The revision records your source claim without authenticating a Git
checkout. No global simulation exclusions are applied.

The shared `analyzeEmail` API accepts `mql: { evaluate, direction }`. The Node
export `@angry-carp/core/node/evaluate-mql` supplies `createMqlEvaluator`.
This keeps subprocess execution outside the extraction and rule-result modules.
The Flue command does not enable or configure imported rules yet. It continues
to consume the same analyzer's ordinary results.

Private analysis JSON retains rule identities, YAML hashes, requirements, import errors,
per-rule outcomes, evidence IDs, and link witnesses. Text and assessment JSON
expose only fixed status names and counts. Imported matches do not change warning
levels, assessment routing, or reporting leads. A requested process failure is
visible and causes standalone exit status 1 without discarding completed checks.
Individual unsupported rules and incomplete evaluations remain report entries.
Only `import` reports include original rule source; `evaluate` reports omit it
to avoid repeating the entire rule collection for each email.

The process adapter sends at most 1 MiB of evidence, collects at most 8 MiB per
output stream, and kills the process on cancellation, output overflow, or its
35-second timeout. There is no shell and no temporary evidence file. This is a
single process per analysis; it is not a background engine or a sandbox for an
untrusted executable.

### Evidence projection differences

The report identifies the projection as `angry-carp-mql-v1`. Predicate support
does not establish equivalence with Sublime's extraction. This projection uses:

- One top-level From mailbox, without substituting Sender or Return-Path. Multiple
  or unparsed From values are unavailable. An absent header is null. Encoded or
  non-ASCII display names remain unavailable because the address parser has not
  established decoded text suitable for matching.
- The first mailbox in one parsed top-level To header, preserving order. Its
  address is lowercased to match observed Sublime behavior. A missing To header
  supplies absent fields. Multiple To headers, failed parsing, quoted addresses,
  trailing-dot domains, and domains outside the existing DNS classifier remain
  unavailable. This deliberately leaves some valid upstream recipient forms
  outside our supported extraction; it does not label them invalid.
- Existing domain classification, including IDNA and public PSL registrable
  domains. Unknown or special suffixes have unavailable root domains.
- Existing top-level HTTP(S) anchor and plain-text occurrences, including marked
  quotes and excluding embedded messages, attachments, and image sources. Link
  fields retain original URL spelling and WHATWG path/hostname decomposition.
  Scheme-relative references use the existing extractor's HTTPS interpretation.
  Query values use WHATWG form decoding, retaining repeated values and malformed
  percent escapes. Fragments decode once while preserving literal plus; invalid
  percent escapes produce absence as in the tested upstream cases. Invalid UTF-8
  becomes replacement characters. Query keys containing decoded NUL remain
  unavailable because upstream key cleanup is not fully modeled.
- Original source IDs for headers and links. Anchor text is never a destination.
  The adapter does not parse HTML again or flatten the authoritative evidence.
- An unavailable link collection when extraction is truncated, fails, or leaves
  unresolved anchor destinations. Some unsupported HTML structures also make
  the collection unavailable. Style blocks alone do not. Ordinary plain-text
  link boundaries retain the existing extractor's documented heuristic limits.

## Code ownership

| Path | Responsibility |
| --- | --- |
| `mql/internal/syntax/` | MQL grammar, pinned generation command, and generated ANTLR lexer/parser. |
| `mql/doc.go` | Rule-parsing package comment. |
| `mql/condition_parser.go` | Parser limits, diagnostics, string decoding, and conversion into supported syntax forms. |
| `mql/ast.go` | Source-positioned syntax forms consumed by the translator. |
| `mql/evaluator/doc.go` | Compilation and evaluation package comment. |
| `mql/evaluator/translate.go` | MQL semantics translated with CEL-Go expression builders. |
| `mql/evaluator/base64.go` | Default scanner binding, candidate selection, and maintained Base64 decoding. |
| `mql/evaluator/substring.go` | Dynamic case-insensitive substring matching and cost tracking. |
| `mql/evaluator/collections.go` | Typed collection lowering and lexical iteration scopes. |
| `mql/evaluator/compile.go` | Type checking and construction of reusable programs. |
| `mql/evaluator/cel_functions.go` | MQL-specific truth operations and cost tracking. |
| `mql/evaluator/evidence.go` | Versioned evidence decoding and availability states. |
| `mql/evaluator/evaluate.go` | Evaluation outcomes, required evidence, and witnesses. |
| `mql/rule_parser.go` | Original YAML ingestion, source metadata, and hashes. |
| `mql/cmd/mql-engine/needs.go` | Token-level needs and predicted gaps for coverage reports. |
| `mql/cmd/mql-engine/coverage.go` | Coverage report, completions and first-blocker display. |
| `mql/cmd/mql-engine/rules.go` | Rule-file acquisition and its limits, shared by all commands. |
| `mql/cmd/mql-engine/main.go` | Standalone command. |
| `core/src/mql/protocol.ts` | TypeScript wire types, report validation, and safe summaries. |
| `core/src/mql/evidence.ts` | Projection from Angry Carp extraction. |
| `core/src/node/evaluate-mql.ts` | Bounded local process execution. |

Package `mql` reads rules and parses conditions. Package `mql/evaluator` compiles and runs them. Generated syntax stays internal. ADR 0024 records why the layout follows sigma-go. The files separate responsibilities without
adding service layers or a plugin framework. The Node placement follows the
repository's existing ownership of local I/O.

## Source lineage

CEL-Go supplies expression constructors, source mapping, type checking, and execution. MQL syntax and behavior come from Sublime's
documentation. The six unchanged fixtures retain Sublime's MIT license.
The parser/backend separation takes design ideas from pySigma; no pySigma code is copied.
ANTLR supplies the lexer/parser machinery. The MQL grammar, semantic translator,
and evidence adapter are original code.
They are not a port of a public Sublime compiler.
The structured results follow Protovalidate-Go's separation of rule failures and
execution errors. Source comments contain pinned references.
