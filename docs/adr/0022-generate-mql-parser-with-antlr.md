# Generate the MQL parser with ANTLR

Use a standalone ANTLR grammar and its maintained Go runtime to parse the
documented MQL subset, then translate into CEL-Go for execution. This makes the
grammar independently reviewable and reusable by other ANTLR targets as support
grows, at the cost of generated files and a pinned Java generator used only by
maintainers. Participle offers simpler Go tooling and a suitable maintained
parser, but ties the grammar definition to Go types; handwritten parsing leaves
more machinery for this project to maintain.

Commit generated Go and pin the generator and runtime together. Keep MQL
semantics, supported capabilities, and input limits explicit. ANTLR supplies
parsing machinery, not a public Sublime compiler or proof of behavioral parity.
