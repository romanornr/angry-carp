# Candidate Sublime fixtures

These original YAML files exercise newly supported language capabilities. They
are separate from the pinned six-rule baseline and are not automatically activated.

The [rule manifest](rules.json) records the source commit, path, Git blob ID and SHA-256 for Sublime's MIT-licensed candidate rule.
Run `npm run mql:rules` to prepare `link_storage_google_lis.yml`.

Positive and negative whole-predicate cases are in `../../evaluator/substring_test.go`.
Matching synthetic evidence proves those cases, not detection quality.

The 2026-09-28 local benchmark found zero matches. Under the all-inbound
assumption, the rule was evaluable for 389 of 481 phishing messages, 2,246 of
2,500 easy ham, and 76 of 250 hard ham. Other messages had incomplete evidence.
This candidate provides no demonstrated detection gain on that development set.
The private report is `.scratch/benchmark/mql-offline/pattern-extension-verified/`.
