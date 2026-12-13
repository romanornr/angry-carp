# Contributing

How to work on Angry Carp itself. To use it, start with the [README](README.md).

<p>
  <a href="https://www.typescriptlang.org/"><img src="assets/icons/typescript.svg" width="26" height="26" alt="" /> TypeScript</a>
  &nbsp; · &nbsp;
  <a href="https://oxc.rs/docs/guide/usage/linter"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/oxc-dark.svg" /><img src="assets/icons/oxc.svg" width="26" height="26" alt="" /></picture> Oxlint</a>
  &nbsp; · &nbsp;
  <a href="https://github.com/vercel-labs/konsistent"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/vercel-dark.svg" /><img src="assets/icons/vercel.svg" width="26" height="26" alt="" /></picture> Konsistent by Vercel Labs</a>
</p>

Strict types, code linting and checked repository conventions. Run `npm run check:types` and `npm run lint` before submitting changes.

## Commands

```sh
npm ci                 # install all workspaces and build the library and CLI
npm test               # build, then workspace tests; cross-language tests require Go
npm run check:types    # build, then tsc --noEmit in every workspace
npm run lint           # Oxlint code checks, then Konsistent file conventions
npm run brands:check   # verify the brand directory snapshot
npm run mql:build      # build the standalone MQL subset engine (requires Go)
npm run check:dupes    # report duplicate code, including tests
npm run check:dupes:new # fail on new matches against the local origin/main ref
npm run check:dupes:renamed # report identifier renames, ignoring comments
npm run check:complexity # rank files and folders by estimated complexity
npm run format:check   # check the Jev test files with Oxfmt
npm run format         # format those same files in place
npm run mql:test       # test the Go engine with the race detector
npm run mql:check      # run Go vet on the engine
```

The first `npm test` fetches two pinned Sublime commits over Git HTTPS and
writes 15 verified rule fixtures. Later runs can use the verified cache offline.
Run `npm run mql:rules` before direct workspace tests, `go test` or benchmarks.
Setup creates missing copies and leaves existing files untouched. If it reports
a mismatch, inspect the named file and move it aside before rerunning setup.
The local Git server tests require `git` and `git-upload-pack`. The CLI uses
`isomorphic-git` and needs no system Git executable.

## Secret check before each commit

`npm ci` switches on a pre-commit hook that runs [gitleaks](https://github.com/gitleaks/gitleaks) on staged changes. It blocks commits containing API keys or other secrets and masks them in its output. Install gitleaks itself once, since npm cannot. [.gitleaks.toml](.gitleaks.toml) adds rules for keys the defaults miss, such as OpenRouter's.

When staged changes touch Go files in `mql/`, the hook also runs [golangci-lint](https://golangci-lint.run/welcome/install/) with [mql/.golangci.yml](mql/.golangci.yml). It checks Go's doc comment convention: every exported name has a comment that starts with that name. Install golangci-lint once as well.

## Conventions

- TypeScript follows the [style guide](docs/typescript-style.md).
- Go follows the [Go style guide](docs/go-style.md).
- [AGENTS.md](AGENTS.md) holds the rules for coding agents working on this repository.
- CodeRabbit reviews use [.coderabbit.yaml](.coderabbit.yaml). Run `coderabbit review --uncommitted --include-untracked` locally.
- The root lockfile records dependency versions for `npm ci`. Parser and comparison packages use exact manifest pins. Flue currently uses a version range.
- MIME, header and URL parsers handle message syntax, while Valibot validates structured inputs and lookup responses at their boundaries.

## Other parts of the repository

- The [MQL subset engine](mql/README.md) is a separate Go library and CLI using CEL-Go. It imports original Sublime rules and evaluates explicit evidence JSON. The analyzer can run it with explicitly configured local rules, and results remain separate from warning policy. The linked guide covers the CLI options and evidence-mapping limitations.
- [Jev development checks](tools/jev/README.md) give advisory reviews of rule ports and comment style. They are never part of the product.
