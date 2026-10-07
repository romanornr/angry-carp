# Benchmark the offline MQL pack

This experiment runs the real Angry Carp analyzer and local CEL-Go binary on
prepared MIME messages. It measures rule matches, unavailable evidence, existing
concerns, and routing separately. Matches do not change warning levels or routing.
The runner asserts that policy output agrees with analysis without MQL.

## Run

From the repository root, with dependencies installed and Go available:

```sh
npm run mql:build
node experiments/phishing-corpus/benchmark-mql.mjs --output .scratch/benchmark/mql-offline/run-1
node experiments/phishing-corpus/benchmark-mql.mjs --output .scratch/benchmark/mql-offline/run-2
node --test experiments/phishing-corpus/benchmark-mql.test.mjs
```

The default input is
`experiments/domain-lookalikes/generated/corpora/messages.jsonl`. Reuse the
[existing corpus preparation](../domain-lookalikes/prepare-mail-corpus.py).
Preparation can download missing public archives; the benchmark itself does not
download anything. The pinned archives and all prepared message hashes must verify.
[benchmark-inputs.json](benchmark-inputs.json) records corpus URLs, publisher
labels, archive hashes, prepared-input hash, and the six baseline rule identities.

The baseline rules are unchanged [Sublime fixtures](../../mql/testdata/upstream/README.md)
with their MIT license. The runner validates the whole pack before analysis.
It rejects missing, edited, unsupported, or extra baseline rules. Global Sublime
simulation exclusions are not applied. This measures individual imported rules,
not the behavior of a configured Sublime deployment.

Each pack evaluation gets its own message cost allowance. The baseline and
candidate are separate alternatives and do not share a total.

Optional arguments:

- `--binary PATH` selects an operator-trusted local executable.
- `--input PATH` selects another prepared JSONL file with `corpus`, `sha256`, and
  `base64` fields. Corpus IDs must be `phishing_2025`, `easy_ham`, or `hard_ham`.
  Custom inputs retain those cohort assignments as unverified caller labels.
- `--candidate DIRECTORY --candidate-revision REVISION` compares a complete
  candidate pack with the pinned baseline. Empty or unsupported candidate packs
  fail the run. This does not activate or install a pack.
- `--output DIRECTORY` selects a new output directory. Existing directories are
  refused. Without this option, a timestamped directory is created under
  `.scratch/benchmark/mql-offline/`.

Keep outputs under ignored storage. `report.json` and `summary.md` use private
file permissions. Corpus contents, subjects, addresses, and destination URLs are
not copied into reports. Detailed reports retain opaque message hashes, evidence
IDs, coverage reasons, and field availability. They are still local research data.

## Read the results

Both profiles use the same inputs, analyzer, and rules:

- `source_context` treats Nazario as received mail under a documented assumption.
  Ham direction remains unknown, so inbound-only rules are incomplete there.
- `all_inbound_assumption` treats every message as inbound. Use this explicitly
  labeled sensitivity run to compare phishing and ham matches. It does not verify
  the messages' original acquisition direction.

`summary.md` reports corpus/profile totals and per-rule outcomes. `report.json`
adds missing-field reasons, engine/input failures, coverage codes, policy routing,
source hashes, effective analyzer limits, and per-message results. The union counts
messages, not the sum of matching rules. A fully evaluable batch has no incomplete
rule or evaluation error. Null remains distinct and counts as evaluable. A match
can coexist with another rule's incompleteness, so the JSON records both total
union matches and matches within the fully evaluable subset.

Candidate comparisons retain new, lost, overlapping, and incomparable sample
hashes for each rule and the union. Missing rules make no contribution to their
pack; unavailable evaluation is incomparable rather than a non-match. Inspect all
new ham matches privately before drawing a quality conclusion.

`compare-packs-across-runs.mjs` applies the same comparison to one pack across
two saved runs, such as before and after an extraction change. It joins messages
by corpus and hash and also reports `body.links` availability per corpus:

```sh
node experiments/phishing-corpus/compare-packs-across-runs.mjs BEFORE/report.json AFTER/report.json
```

The runner preserves every input in denominators, rejects within-corpus duplicate
hashes, and reports global unique-message counts and hashes shared across corpora.
Cohort denominators stay intact when a hash occurs in two corpora. It does not group near-duplicate
campaigns or create a final holdout. Previously examined Nazario messages and
SpamAssassin's historical ham are development evidence, not a measurement of
modern inbox precision or unseen phishing recall.

DNS, RDAP, and IP RDAP are disabled. A fail-fast `fetch` guard makes an unexpected
request fail the run, including requests swallowed by downstream error handling.
The guard is not an operating-system network sandbox. The engine does not fetch
links or email resources, and the runner sends no mail or model requests.

## Reproduce a run

Each report pins the input, analyzer sources, engine sources and binary, runner,
reference data, dependency files, and original YAML. The runner checks relevant
implementation and input hashes again after analysis and fails if they changed.
No wall-clock timestamps or timings enter the semantic report, so identical inputs
and implementation should produce byte-identical JSON. Compare both reports:

```sh
cmp .scratch/benchmark/mql-offline/run-1/report.json .scratch/benchmark/mql-offline/run-2/report.json
```

The tests run the actual analyzer and Go binary on synthetic mail, including two
rules matching one message, incomplete link extraction, unknown direction, failed
input, malformed manifests, pack rejection, candidate deltas, output privacy, and
overwrite refusal. They do not require the private development corpus.
