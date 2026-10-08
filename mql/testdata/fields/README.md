# Field reference observations

`first-batch-reference.json` records what Sublime's public analyzer returned for synthetic messages, observed on 2026-09-29 through `https://analyzer.sublime.security/v0/messages/analyze`. It covers `subject.base`, `body.html.raw`, and the link fields `display_text`, `href_url.query_params` and `href_url.domain.root_domain`. The messages are made up and contain no real mail.

`plain-links-reference.json` records which links Sublime found in synthetic plain-text bodies, observed on 2026-09-29 and 2026-10-03, and which bare-host endings it accepts. `core/src/mql/sublime-plain-links.test.ts` checks the extractor against every case.

`html-links-reference.json` records which HTML links Sublime lists in `body.links`, observed on 2026-10-07 for synthetic messages, with every projected field queried separately. `core/src/mql/evidence.test.ts` checks the projection against every case. Cases whose link-list membership or order is unverified leave `body.links` unavailable. Listed links may keep unavailable individual fields when their projection is unverified.

`pattern-functions-reference.json` records what Sublime's analyzer returned for literal MQL queries using the string and regex functions this engine implements, observed on 2026-10-03. `"error"` means Sublime failed the query, and the engine refuses to compile it. `mql/evaluator/evaluate_test.go` checks the engine against every case.

These are observations of one deployment on given dates, not a specification. `core/src/mql/evidence.test.ts` checks that Angry Carp's projection reproduces them. Cases the observations do not cover stay unavailable in the projection rather than guessed.

`rules/` holds the seven Sublime detection rules this batch made importable, unchanged from [sublime-rules at ba89962b1ae8395a67d5214d7ae1f04682b12347](https://github.com/sublime-security/sublime-rules/tree/ba89962b1ae8395a67d5214d7ae1f04682b12347/detection-rules), with their MIT license. `rules/message-reference.json` pairs synthetic messages with the verdict Sublime's analyzer returned for each rule on 2026-09-29. `core/src/node/evaluate-mql.test.ts` checks that analysis plus the engine reproduce every verdict.
