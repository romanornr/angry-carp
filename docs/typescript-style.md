# TypeScript style

## Run the checks

Run `npm run lint`, `npm run check:types`, and `npm test` from the repository
root. Linting builds the package exports first, checks library, CLI,
and Flue source with Oxlint, then runs Konsistent. Both checks include tests
where their rules apply and neither rewrites files during `npm run lint`. `npm run lint:structure`
runs Konsistent alone without building or making network requests.

[Oxlint](https://oxc.rs/docs/guide/usage/linter/type-aware) and its
`oxlint-tsgolint` engine are project-local dev dependencies. The root
`.oxlintrc.json` enables correctness rules, promise handling, rejection
of explicit `any`, and the targeted blank-line rules below. Import restrictions reject Flue and Pi imports and
re-exports in `core/` and `cli/`, including literal dynamic imports.
They are review aids, not a filesystem sandbox or a complete
dependency-graph check.

The configuration preserves intentional patterns: Node's runner owns
top-level test promises outside the Jev workspace, `using` declarations own resource cleanup, and
object-rest destructuring can omit fields. Authentication parsing and
terminal escaping intentionally match control characters. Tests may
stringify captured values and sort comparison fixtures without a comparator.
The `test` exemption also matches `t.test`, so await or return subtests
explicitly. Other promise calls inside tests remain checked. Oxlint does not enforce a line-length limit. The explicit
`oxlint --fix` option can apply spacing fixes; the normal lint command only checks.

### Tooling pilot

Run `npm test` as usual. The Jev workspace runs its two test files with Vitest
and keeps Node's strict assertions. All other workspaces use the Node runner.
`npm run format:check` and `npm run format` cover only Jev tests. Use the
latter to rewrite them. Keep formatting changes out of unrelated refactors.

`npm run check:dupes` reports existing matches, including tests. For a branch
check, fetch `origin/main` first and run `npm run check:dupes:new` from the
repository root. JSCPD compares the working files with that Git revision.
Inspect matches for shared behavior before extracting a helper. The check
runs separately from lint so lint also works without a Git remote.

### Tool selection, checked 2026-09-24

TypeScript 7.0.2 was already installed and was npm's latest stable release.
[typescript-eslint currently supports TypeScript below 6.1](https://typescript-eslint.io/users/dependency-versions/).
Oxlint's type-aware engine uses TypeScript Go, avoiding a second compiler
installation solely for ESLint. Keep the existing typecheck command.

[Konsistent](https://github.com/vercel-labs/konsistent) is a project-local
dev dependency. Its presence conventions require all four workspace README files and the assessment-output and report-preparation
regression test files. Builds and TypeScript already check the implementation
files and their consumed exports. Four additional conventions require adjacent
library tests, imports from the tested module, and restrictions on selected Node
and relative library imports. Approved exceptions and limitations are recorded
in the structural-lint research.
Konsistent misses global `fetch`, re-exports, and dynamic imports; its import
checks supplement Oxlint and code review. Oxlint separately rejects `fetch` and
`globalThis.fetch` in `core/src/` outside `lookups/request-json.ts` and tests.
The lookup transport checks the caller's lookup permission before sending.
`node/rule-pack/acquire.ts` checks `allowNetwork` before calling `download.ts`
to fetch the pinned commit through `isomorphic-git`. The HTTP adapter restricts
endpoints, refuses redirects and limits request and response bytes.
This lint rule does not sandbox network access through other APIs.

Presence and import checks do not establish documentation or test quality.
The convention test removes each guide, both regression files and the routing
and request-json tests in turn. Workspace builds and type checks still matter
when an entire directory disappears.

Keep `konsistent.json` at the root and run the npm scripts there. The root is
the tool's default config location. `.github/` is an optional location selected
with `--config-path`; moving the config does not change the working directory
used to match files. It adds no checking capability.

AI SDK uses Konsistent for repeated provider contracts.
Our smaller codebase does not have that family of implementations. Vue Router
was an Oxlint precedent, not another Konsistent adopter. Reassess additional
rules against concrete mistakes they catch beyond the existing gates.

If a file was removed accidentally, restore its meaningful content. For an
intentional move, update the convention and fixture test together. An empty
replacement passes the presence check but does not restore the lost coverage.
Run `npm run lint:structure` and `npm test` after changing the configuration.

The optional upstream [konsistent-fix-violations skill](https://github.com/vercel-labs/konsistent/blob/1dac00eee7762eece7ef631533176cc25840d1d9/skills/konsistent-fix-violations/SKILL.md)
guides agents through deciding whether a rule or the code needs correction.
It uses an interactive approval workflow and defers configuration authoring
to the separate `konsistent-config` skill. The local installation is under
`.agents/skills/konsistent-fix-violations/`, which is gitignored; it is not
bundled with Angry Carp's runtime or installed globally. The skill adds no
lint rules. Use the installed package docs for predicate compatibility.

Pinned `oxlint` 1.82.0 was published on September 7, and `oxlint-tsgolint`
7.0.2001 on July 21. Both were over two weeks old at review. Archive hashes
and npm registry signatures were verified for both wrappers and their
Linux x64 artifacts. None declared install hooks. The OSV query returned
no advisories for those versions on September 24. Installation used
`--ignore-scripts`; no existing dependency version changed. These checks
do not constitute a source or native-binary malware audit.

Konsistent beta.9 was published on September 2, over three weeks before
adoption. The isolated trial verified archive hashes and npm registry
signatures for its dependency set; none declared install hooks, and OSV
returned no advisories for those versions. The six newly installed root
dependency artifacts match that reviewed set. Existing locked versions
were unchanged. That release carried a nested TypeScript 5.9.3 for parsing.
The project's compiler remains 7.0.2. This is a development-only dependency
and does not enter the installed checks or CLI runtime dependency trees.
For updates, inspect the release changes, regenerate the lockfile with
scripts disabled, review new artifacts, and rerun the negative fixtures.

## Readability and size

- Prefer one line for a cohesive expression, including a returned object or
  array, when it reads clearly. Length alone is not a reason to split it.
  Use blank lines between logical sections while keeping expressions compact. See
  [`routeAnalysis`](../core/src/email-analysis/routing.ts) for the intended spacing.
- Separate functions with one blank line. Inside a function, use blank lines
  between distinct operations, not between every statement or after every block.
- Keep related one-line type aliases together; separate multiline type
  declarations with blank lines. Separate setup from a following `try` block.
- Put multiple statements in a conditional block on separate lines.
- Useful comments and whitespace do not count against simplicity. Reduce
  concepts and duplication rather than squeezing more statements onto a line.
- Prefer explicit `if` statements and early returns over ternary
  expressions. Use `else` when it makes the alternatives easier to follow.
- Use an exhaustive `switch` when handling a discriminated union.
- Reduce code by removing redundant work, duplicated decisions, and
  unnecessary wrappers. Prefer fewer concepts over fewer physical lines.
- Keep related logic together. Extract a function when its name explains
  a meaningful operation or removes distracting detail from its caller.
- Avoid helpers that merely forward arguments or force readers to jump
  between files.
- Keep mutable state in the smallest practical scope.
- Follow existing formatting. Avoid unrelated formatting changes.

Blank lines group code by purpose, without expanding its expressions.

Bad: setup, processing, and result run together.

```ts
function decodeParts(parts: Uint8Array[]) {
	const decoder = new TextDecoder();
	const decoded: string[] = [];
	for (const part of parts) decoded.push(decoder.decode(part));
	return decoded;
}
```

Good: the statements stay compact, with space between the three stages.

```ts
function decodeParts(parts: Uint8Array[]) {
	const decoder = new TextDecoder();
	const decoded: string[] = [];

	for (const part of parts) decoded.push(decoder.decode(part));

	return decoded;
}
```

## Enforced blank-line boundaries

Oxlint loads pinned `@stylistic/eslint-plugin` 5.10.0 through its JavaScript-plugin API. `padding-line-between-statements`, `lines-around-comment`, and `no-multiple-empty-lines` are enabled. The [upstream padding implementation](https://github.com/eslint-stylistic/eslint-stylistic/blob/efbb1bc0e5aaedc4695c44a03f46f4fcbbe58712/packages/eslint-plugin/rules/padding-line-between-statements/padding-line-between-statements.ts) matches adjacent statements and preserves comment attachment when fixing. No local parser or formatting rule is maintained.

The configuration requires a blank line:

- Before standalone line or block comments, including comments between `else if` branches. Comment groups stay together and attached to the following code. Comments at the start of a file or directly inside a block, object, array, class or TypeScript declaration need no preceding blank line. Inline comments and standard lint directives keep their existing placement.
- Before and after function declarations, including exported functions.
- Around multiline type aliases and interface declarations. Related one-line aliases can stay together.
- Before and after loops, `try` statements, and `switch` statements.
- Before a multiline `if` with a braced body, and between a multiline `if` and a following variable declaration.
- Before returns directly in a function body, except a return immediately following a compact one-line `if` guard.

At most one empty line is allowed between code sections. The rules leave related variable declarations, compact guards, and cohesive expressions alone. They do not require a blank after every block. Arbitrary sequences of calls or assignments can still contain distinct operations that require human judgment; these rules enforce structural boundaries, not inferred meaning.

These rules never wrap an expression because of its length. Long calls, object literals, arrays, signatures, type aliases, and return expressions remain allowed. A line can still need separation because it contains two distinct statements across a configured boundary, regardless of its length. The separate instruction about multiple statements inside a conditional remains a review rule, not a line-length limit.

`npm test` runs `scripts/style.test.mjs` against the real Oxlint executable and repository configuration. Fixtures prove that missing separators fail, spacing fixes settle within two passes and remain unchanged on a third, leading comments remain attached, and long expressions and template-literal content remain byte-for-byte unchanged. The normal `npm run lint` command enforces the same configuration across library, CLI, agent, and checked scripts.

When both comment spacing and statement spacing insert at the same boundary, Oxlint can leave two blank lines after one `--fix` pass. Run a second pass to normalize them, then run lint without `--fix` to check the result. The fixtures cover this overlap.

The plugin is a development dependency. npm also resolves its ESLint peer dependency, but Oxlint remains the lint runner. No runtime workspace depends on this tooling. Changing parser or plugin versions requires rerunning the spacing fixtures because Oxlint's JavaScript-plugin API is still marked alpha.

## Types and errors

- Reuse authoritative library and domain types instead of copying them.
- Validate external input at entry points. Trust validated internal types.
- Prefer narrowing over `as` assertions. Use `unknown` instead of `any`
  for values whose shape is not established.
- Keep `try` blocks focused on the operation whose failure is handled.
  Use `finally` for cleanup that must happen on success and failure.
- Move substantial callback definitions outside cleanup blocks when that
  makes the operation easier to read.
- Catch errors where recovery or safe translation is possible.
  Keep credentials out of error messages and logs.

## Comments and JSDoc

- Write comments for someone new to the code. Say what happens in everyday words,
  then why. Use a technical term once, where the code needs it, with an example.
- Use names, types, and control flow to explain the mechanics. Use comments
  to explain purpose, design history, and constraints those cannot express.
- Open substantive modules with an orientation comment: the problem they
  solve, their place in the execution flow, and the decisions a reader needs
  before reading the implementation. Tiny adapters and obvious declarations
  need no boilerplate. Preserve shebangs and required framework directives.
- Use connected prose to explain why a design was chosen. For algorithms, prefer
  a short purpose and source introduction followed by `Steps`, `Behavior and
  guarantees`, and `Implementation choices` when those sections help the reader.
  Number the steps and use bullets for independent properties or adaptations.
  [Winnowing](../core/src/text-reuse/winnowing.ts) shows this format.
- Keep one idea per sentence or list item. Start each step, property, and
  reason on its own line, wrapping only when needed for readability.
  Use repository-root paths in code comments, such as `docs/text-reuse.md`,
  instead of chains of `../`. Markdown documents retain normal relative links.
- Keep algorithm sections concise. Define symbols where they first appear,
  qualify guarantees with their assumptions and limits, and explain significant
  differences from the source. Distinguish choosing a published variant from
  changing its algorithm. Avoid unmeasured performance claims and speculative
  instructions to replace the implementation. Include a reason for a departure
  and, when supported by evidence, a concrete condition for reconsidering it.
- Omit sections that add no useful context. Ordinary adapters do not need an
  algorithm template. Avoid internal shorthand and compressed notes joined by
  semicolons. Put caller-specific contracts beside the function, and keep shared
  algorithm properties in one place instead of repeating them in every comment.
- Explain algorithm and software lineage where it matters. Name the source,
  the idea used, and the local changes or limits. Distinguish implementing a
  standard, following an algorithm, adapting upstream code, taking inspiration
  from a design, using a dependency, and making a project-specific choice.
  Do not describe an independent implementation as a port or invent lineage.
- Verify cited sources. Link papers and standards to stable URLs and upstream
  code to a commit-pinned file, with a symbol or section when useful. Preserve
  required attribution and license notices when copying or adapting code.
  Explain the relevant idea in the comment. A link alone is not an explanation.
- Use comments for non-obvious reasons, external constraints, security
  boundaries, or ordering requirements that code alone cannot explain.
- Place module context at the opening and local reasoning immediately above
  the relevant code. Use as much space as the explanation needs, with no fixed
  line cap. Avoid repeating the same explanation at both levels.
- Avoid comments that narrate the next statement, decorative section
  banners, and commented-out code.
- Use JSDoc when callers need a contract that the signature cannot express:
  side effects, ownership, cancellation behavior, or important failure
  conditions. Being exported alone does not require JSDoc.
- Do not repeat TypeScript types in `@param` or `@returns` tags.
- Keep full architecture decisions and operating instructions in project docs.
  Summarize the reasoning needed to understand a module in its comment, and
  link to the relevant doc for alternatives, evidence, or operating details.
- Give TODOs a concrete remaining action and an issue reference or removal
  condition. Update or remove comments when their assumptions change.
