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
  --file mql/base64.go --file mql/base64_test.go --file mql/substring.go --diff main~3..main
```

- `--rule` is the upstream rule, unchanged.
- `--file` adds a whole file, and can repeat. `--diff` adds `git diff <range>`. Pass at least one of them.
- `--questions extra.json` adds rule-specific questions, as a JSON object of names to instructions.
- `--preview` prints the request without sending it or needing the key. `--json` prints every answer instead of only the flagged ones.

Each question asks whether an obligation holds, is violated, or is not shown by the supplied material. Every question is asked twice, the second time with the options in reverse order. An answer needs a look when it is not "holds", when Jev's confidence is below 0.8, or when reordering the options changes it: an answer that depends on option order is a guess, whatever its confidence. The command never fails on flagged answers: they are leads to check against code and tests, not verdicts.

## Check comment style

Run it by hand when you want a comment review. It is not part of the commit hook. From the repository root:

```sh
npm run jev -- comment-style                        # comments touched by staged changes
npm run jev -- comment-style --diff main~3..main    # comments touched by a commit range
npm run jev -- comment-style --file mql/collections.go
```

Plain code checks the measurable rules, with no Jev request:

- `wrapped_sentence`: a sentence continues on the next line. Keep each sentence on one line, however long.
- `semicolon`: a semicolon joins two sentences.
- `two_sentences`: two sentences share one line. Decimals such as 0.1 and dotted names such as cel.bind do not count.
- `doc_path`: the comment points to a document or ADR instead of stating the reason.
- `too_long`: more than 4 lines of text inside code. Lines holding only a link, file overviews and `/** */` contracts are exempt.
- `uneven_lines`: line lengths differ by more than 15%. Rebalance the sentences so the block reads evenly.
- `not_telegraphic`: two or more articles or filler words, such as "the", "a" or "just". Drop them where meaning survives. The check names the words and cannot tell when one is needed.
- `name_first`: a Go comment directly above a function, method, type, constant or variable does not start with that name. Unexported names count too, since revive checks only exported ones.

Jev judges what code cannot, one request per comment, with the code that follows it:

- `jargon`: a term a newcomer would need to look up.
- `restates_code`: only repeats what the code does. Not asked for a Go doc comment directly above an exported name, since Go requires one there.
- `status`: describes status or progress instead of a lasting fact.
- `unexplained_source`: cites a source without saying which idea it takes.

A Jev answer counts when its probability is at least 0.65. `--preview` runs the code rules and prints the requests without sending them, so it needs no key.

## What is sent and kept

Only the files, diff and rule you pass are sent, to TypeSafe through OpenRouter. Never pass email content or credentials. Nothing is saved. `--json` prints every answer, including unflagged ones, for tuning thresholds. Redirect it outside the repository, such as `mkdir -p /tmp/jev && npm run jev -- comment-style --json > /tmp/jev/run.json`, because TypeSafe's terms forbid publishing benchmarks of the service. Keep Jev's accuracy out of committed documents for the same reason.
