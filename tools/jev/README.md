# Jev development checks

Advisory checks that ask Jev, TypeSafe's decision model, fixed questions about work in this repository. They print only the answers that need a closer look. They are development tools, never part of the product: [ADR 0023](../../docs/adr/0023-use-jev-as-an-advisory-development-check.md) records the boundary.

## Set up the key

Put the dedicated OpenRouter key in the Git-ignored root `.env`:

```sh
JEV_API_KEY=...
```

The npm script loads that file when it exists. An exported `JEV_API_KEY` works too. Use a key with a spending limit, and never one shared with the Flue agent.

## Review a rule port

From the repository root:

```sh
npm run jev -- rule-port --rule mql/testdata/wordpress/link_wordress_recipient_email.yml \
  --file mql/strings.go --file mql/strings_test.go --diff main~3..main
```

- `--rule` is the upstream rule, unchanged.
- `--file` adds a whole file, and can repeat. `--diff` adds `git diff <range>`. Pass at least one of them.
- `--questions extra.json` adds rule-specific questions, as a JSON object of names to instructions.
- `--preview` prints the request without sending it or needing the key.

Each question asks whether an obligation holds, is violated, or is not shown by the supplied material. An answer needs a look when it is not "holds", or when Jev's confidence is below 0.8. The command never fails on flagged answers: they are leads to check against code and tests, not verdicts.

## What is sent and kept

Only the files, diff and rule you pass are sent, to TypeSafe through OpenRouter. Never pass email content or credentials. Each run is saved under `.scratch/jev/<check>/`, which Git ignores, because TypeSafe's terms forbid publishing benchmarks of the service. Keep Jev's accuracy out of committed documents for the same reason.
