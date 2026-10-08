# Follow sigma-go's package layout for the MQL engine

Split the Go engine the way [sigma-go](https://github.com/bradleyjkemp/sigma-go/tree/0c42bd984cf291871b99c4e34f380132bfc5980c)
splits its Sigma rule engine. The root package `mql` owns what a rule is: the YAML document, the condition parser and a public syntax tree.
`mql/evaluator` owns running it: lowering to CEL-Go, the custom CEL functions, evidence decoding and the five outcomes.
The ANTLR grammar stays in `mql/internal/syntax`, matching sigma-go's `internal/grammar`. The rule inventory moves to the `mql-engine` command, its only user.
Of the six engines compared (sigma-go, expr, CEL-Go, OPA, cel-policy-templates-go and SpiceDB's caveats), sigma-go is closest in purpose and size:
YAML detection rules with their own condition grammar, about 900 lines of rule parsing and 1,500 of evaluation.

The engine previously kept every stage in one package because its syntax tree was private, which hid the pipeline and blocked any split.
Making the tree public is what lets the evaluator live in its own package, as in sigma-go. Imports run one way: evaluator to mql to internal/syntax.
We differ where our pipeline differs. Lowering to CEL is the evaluator's setup step, the counterpart of sigma-go's `ForRule`.
Evidence input is typed, because it distinguishes present, absent and unavailable fields. Rules keep revision, path and digest for provenance.
The function library stays inside `evaluator` until its translation and runtime parts are separated.
More packages, as in cel-policy-templates-go or expr, would add boundaries this size does not need.
