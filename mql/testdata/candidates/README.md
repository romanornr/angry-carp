# Candidate Sublime fixtures

These original YAML files exercise newly supported language capabilities. They
are separate from the pinned six-rule baseline and are not automatically activated.

`link_storage_google_lis.yml` is the
[upstream rule](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/detection-rules/link_storage_google_lis.yml).
Its SHA-256 is `81ccf51a5a6b48c725cb54e53ed853b93f746ab71e2f82ee5f0fdfe455f75ba2`.
The rules are Sublime Security's, MIT-licensed, and not stored in this repository.
`rules.json` lists each by commit and git blob hash.
`npm run mql:rules` (also run by `npm test`) downloads that commit into the user cache, where Sublime's licence stays with its rules, and writes verified copies of the listed rules here, ignored by git.

Positive and negative whole-predicate cases are in `../../substring_test.go`.
Matching synthetic evidence proves those cases, not detection quality.

The 2026-09-28 local benchmark found zero matches. Under the all-inbound
assumption, the rule was evaluable for 389 of 481 phishing messages, 2,246 of
2,500 easy ham, and 76 of 250 hard ham. Other messages had incomplete evidence.
This candidate provides no demonstrated detection gain on that development set.
The private report is `.scratch/benchmark/mql-offline/pattern-extension-verified/`.
