# Original Sublime rule fixtures

The [rule manifest](rules.json) records the source commit, path, Git blob ID and SHA-256 for six MIT-licensed Sublime rules.
Run `npm run mql:rules` to prepare the local copies.

They exercise complete predicates and their exclusions. They are not a default
warning pack, a phishing benchmark, or a claim of Sublime platform equivalence.
The repository's separate global simulation exclusions are not implemented.
Positive and negative synthetic evidence cases live in `../../evaluator/evaluate_test.go`.
