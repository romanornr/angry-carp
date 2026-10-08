# Repository instructions

For authorized email analysis in this checkout, run `./node_modules/.bin/angry-carp instructions`. Outside the checkout, use `angry-carp instructions`. If the executable is missing, follow [the CLI setup guide](cli/README.md). For connected Gmail, follow the workflow's acquisition steps before asking for an upload. Repository development instructions below do not replace that user workflow.

## Planning and research

Planning maps and tickets live in `.scratch/planning/`, and research notes in `.scratch/research/`. Git ignores both. Create new ones there, never under `docs/`. Committed docs name them without linking.

## Portable assessment instructions

Keep `phishing-triage.md` usable as a standalone download by people and agents without Flue or this repository's TypeScript code. Shared structured-assessment rules live in `core/instructions/`. Put Flue-specific tool instructions and runtime integration under `flue/`, loaded separately from those rules.

When changing workflow distribution or runtime boundaries, follow [ADR 0004](docs/adr/0004-distribute-workflow-independently.md).

When updating reporting routes, follow [the channel update procedure](docs/updating-reporting-channels.md). It covers source edits, review dates, generation, and drift checks.

## Code ownership

`core/` owns reusable checks, output functions and their schemas. Its `node/` modules own local file access. `cli/` owns standalone commands; `flue/` owns Flue bindings, authentication and conversation storage. Both import the library through its package exports. `tools/jev/` owns advisory development checks that call Jev. Product code never imports it, as [ADR 0023](docs/adr/0023-use-jev-as-an-advisory-development-check.md) records. For package boundaries or command migrations, follow [ADR 0012](docs/adr/0012-separate-cli-from-flue.md); migrate callers and delete obsolete paths together. Package separation does not restrict filesystem access or create a credential sandbox.

## Skills to apply

Read and apply these skills when the corresponding work arises:

| Work | Skill |
|---|---|
| Reading or changing TypeScript | `typescript-best-practices`, including its required `principle-type-system-discipline` prerequisite |
| Integrating a new requirement into the design | `principle-redesign-from-first-principles` |
| Planning an addition, refactor, or rewrite | `principle-subtract-before-you-add` |
| Choosing abstractions or assessing change size | `principle-laziness-protocol` |
| Diagnosing and fixing a bug | `principle-fix-root-causes` |

Apply the relevant skills together. Design with the complete requirement
in mind, then deliver the smallest coherent increment.

Keep necessary input validation, security boundaries, and resource cleanup.
Reduce complexity by addressing its cause rather than removing safeguards.

Follow the user's agreed review and implementation steps. A skill does
not authorize expanding the scope or skipping review.

When reading or changing TypeScript, follow [the shared style guide](docs/typescript-style.md).
When reading or changing Go, follow [the Go style guide](docs/go-style.md).
