# Standalone commands

This workspace runs email analysis, HTML extraction and host-assisted report preparation without Flue, Pi or a model. Its only runtime dependency is `@angry-carp/core`. Node.js 24 is required.

## Use an existing agent

After `npm ci` at the repository root, put the local executable on your shell's PATH:

```sh
export PATH="$(pwd)/node_modules/.bin:$PATH"
angry-carp --help
```

The executable works from other directories. Paths to message and output files resolve against your current directory. It uses the existing build; run `npm run build` after source changes.
The root `analyze`, `extract:links` and `report` scripts also run this build directly.
For example, `npm run --silent analyze -- assets/demo/demo.eml` runs the demo
without recompiling or printing npm script headings. `npm ci` builds during setup;
if you install with `--ignore-scripts`, run `npm run build` once before use.
See the upstream comparison.

Save the output of `angry-carp instructions skill` as `SKILL.md` inside the chosen host's `angry-carp` skill directory. Codex uses `~/.agents/skills/angry-carp/`; Claude Code uses `~/.claude/skills/angry-carp/`. Review an existing file before replacing it. The short skill loads its workflow from the installed executable, so detailed instructions are not copied into each host. Installing the skill alone does not install the executable. See the source-backed discovery comparison.

Invoke `$angry-carp` in Codex or `/angry-carp` in Claude Code with an authorized original email. Automatic selection depends on the host. No mailbox connector or monitoring is installed by this command. The skill does not pre-approve shell commands with `allowed-tools`; execution remains subject to the host's permissions.

```sh
angry-carp analyze /private/original.eml --format json --output /private/new-packet.json
angry-carp instructions assessment
angry-carp assess /private/new-packet.json /private/selection.json
```

Full text output ends with the plain-language summary, after evidence and lookup
records. The short `--summary` view starts with the warning when concerns exist. A named rule for a concealed
Google SAML link with a recipient-lookalike sign-in address produces "WARNING:
Likely phishing". Other concerns produce "WARNING: Suspicious email". The count
does not select the verdict. The display shows all retained contributing signs
and context notes, with incomplete checks called out separately. With no
concerns or material gaps it prints "No warning signs found. This is not a safety
verdict." There is no generic sign-in advice.

Full evidence precedes the plain-language explanation by default, including
finding IDs, reporting leads, registrations and check limitations.
Use `angry-carp analyze /private/original.eml --summary` for a shorter view with
at most three warning signs and three context notes. The former `--details` flag
has been removed because its output is now the default.
This changes presentation only; it does not run more checks or send reports.
Text wraps to the terminal width, up to 100 columns. Pipes use 80 columns and no
color. A nonempty `NO_COLOR` or `NODE_DISABLE_COLORS`, or `TERM=dumb`, also disables
color, even with `FORCE_COLOR` set. An unavailable terminal width falls back to 80.

`--offline` retains local findings and reported authentication claims. Both text views name the switched-off lookups, even when there are no targets. Intentional offline skips alone do not request AI assessment; local concerns and other material gaps still do. Private JSON records `lookupPermission` and each planned offline skip. Assessment JSON includes a citable `lookup_permission` record and keeps skipped-check counts. Offline does not replay saved answers or establish that the message is safe.

`--format json` writes one version 2 packet to stdout. It contains `analysis` from the existing reduced assessment projection and `assessmentEvidence` with selectable IDs. Domain comparisons use named `resemblance` observations instead of the version 1 comparison fields. Diagnostics stay on stderr. `--output` optionally saves this same packet with mode `0600` and refuses overwrite. `--json` remains the separate full private analysis export, also version 2. Neither file is created by default.

`assess` accepts saved version 1 and version 2 packets and renders their recorded evidence without rerunning detection. It does not reinterpret old comparisons or migrate stored files. Other packet versions are rejected.

An existing output path exits 2 before lookups. A later save failure exits 4 after emitting the result on stdout; reuse that result instead of repeating analysis. A crash during a file write can leave incomplete JSON. Validate saved files before reuse, and retain or remove incomplete output explicitly. No automatic overwriting or cleanup of user files occurs.

On completed no-concerns routing, return the result without further assessment. On concerns or material gaps, the host supplies a structured selection following `instructions assessment`. `assess` validates and renders recorded evidence without network requests or another model call. It rejects unknown IDs, extra selection fields, unsupported packet versions, duplicate record IDs and packets whose routing does not require assessment. Packet files are caller-retained evidence, not authenticated receipts. Keep them unchanged. This path does not include a `reviewed_text` selection because the packet contains no message body.

`angry-carp instructions reporting` loads reporting instructions only when requested. It includes the preparation-file procedure. The existing `report start` and `report check` commands require retained private analysis and explicitly reviewed request/research/draft files. They do not send reports.

## Install the built packages outside the repository

The packages are private and are not claimed to be published on npm. Build and pack both workspaces locally:

```sh
npm run build
npm pack --workspace @angry-carp/core --ignore-scripts
npm pack --workspace @angry-carp/cli --ignore-scripts
```

In a separate installation directory, pass both generated tarball paths to `npm install --ignore-scripts`. The CLI's dependency resolves to the supplied checks package. Put that directory's `node_modules/.bin` on PATH. No Flue or Pi dependency is required. All instruction files and the reference snapshot travel with these packages. Rebuild before packing; `--ignore-scripts` intentionally does not build for you.

## Develop in the checkout

From the repository root after `npm ci`:

```sh
npm --silent run analyze -- evidence/emails/example.eml
npm --silent run extract:links -- evidence/example/body.html evidence/example/links.json
```

These commands build the library, then compile the CLI to JavaScript. Input and output paths are relative to the repository root. Absolute paths also work. When running a workspace script with `npm --prefix cli`, paths are relative to `cli/` instead. These direct scripts use the existing build; rebuild from the root after source edits.

Analysis permits bounded DNS and RDAP lookups by default. Add `--offline` to switch off DNS, domain registration, and IP registration lookups. It never visits candidate websites. The terminal displays findings, reporting candidates and incomplete checks without printing the email body or raw headers. Add `--json evidence/emails/example.analysis.json` to save the private structured result. No analysis file is created by default.

`angry-carp analyze` and Flue triage accept repeatable `--reference-domain`, for example `angry-carp analyze original.eml --reference-domain coinbase.com --reference-domain paypal.com`. Use only references explicitly supplied by the operator, never names inferred from the message. They are unverified comparison targets, disclosed in the analysis packet, and enable concerns for adjacent swaps and Latin-folded labels. The analyzer uses at most 16 references. Additional values create a `reference_limit` coverage gap; unsupported comparison inputs create `unsupported_comparison_input`.

HTML extraction uses no network. Its output contains full references and a separate hostname summary. Both commands create output files with mode `0600` and refuse an existing output path. A hostname can contain a private identifier; the summaries are not anonymization.

See [analysis behavior](../docs/email-analysis.md) and [HTML extraction](../docs/email-links.md) for input, output and coverage contracts. [Flue assessment](../flue/README.md) is a separate consumer for optional AI interpretation.

For reporting, `npm --silent run report -- start ...` creates a private preparation from a reviewed request and existing analysis. Your AI host performs targeted research. `report -- check ...` checks its attributed research and exact draft against that preparation. It never searches or sends. [The report-preparation guide](../docs/report-preparation.md) documents the input files, source policy and operator-review boundary. Held reports exit 3, input/file failures exit 1 and usage errors exit 2.

`src/analyze.ts`, `src/extract-links.ts` and `src/report.ts` own command arguments and output. Shared formatting, disclosure, reporting checks and bounded file reading live in `core/`. Root `npm test` and `npm run check:types` build the library and check all workspaces. [ADR 0012](../docs/adr/0012-separate-cli-from-flue.md) records the boundary.

The result includes routing: completed checks with no concerns need no AI; detected concerns or remaining material gaps require assessment. This command never calls a model. Both analysis commands accept `--source-notes <reviewed-notes.json>`; see [source-note fields and disclosure](../docs/email-analysis.md#supply-reviewed-source-notes). The library reuses successful lookups and permits at most two attempts per check within the shared request budget and deadline.

## Evaluate a local imported rule collection

Build the optional engine with `npm run mql:build` from the repository root.
Use `analyze --mql-engine <binary> --mql-rules <directory> --mql-revision <revision>`
to evaluate original YAML rules through the shared analyzer. Add `--direction
inbound` or `--direction outbound` when you know the message direction. Without
that assertion, rules that require direction remain incomplete.

Text and assessment JSON show counts. `--json` stores private per-rule details,
including rule identities and witnesses. Import reports retain original rule source. These supplemental results do not
change warning levels, model routing, or reporting leads. A missing or failing
requested engine gives exit status 1 and retains completed analysis on stdout.
Unsupported rules remain import-report entries, separate from message-level gaps.

With `--mql-engine` alone, analyze fetches the pinned Sublime commit over Git
HTTPS on first use and verifies the cached files before each reuse.
`--offline` requires a valid cached pack. An unavailable pack gives exit status 2.
Supply both `--mql-rules` and `--mql-revision` to bypass rule acquisition entirely.
The engine binary must already be installed. Unsupported rules remain report entries. The
[engine guide](../mql/README.md#analyze-an-eml-with-local-rules) provides a complete
example and documents extraction differences and process limits.
