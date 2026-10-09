# Original Sublime rule fixtures

These six rules are Sublime Security's, MIT-licensed, and not stored in this repository.
`rules.json` lists each by commit and git blob hash.
`npm run mql:rules` (also run by `npm test`) downloads that commit into the user cache, where Sublime's licence stays with its rules, and writes verified copies of the listed rules here, ignored by git.

They exercise complete predicates and their exclusions. They are not a default
warning pack, a phishing benchmark, or a claim of Sublime platform equivalence.
The repository's separate global simulation exclusions are not implemented.
Positive and negative synthetic evidence cases live in `../../evaluator/evaluate_test.go`.
