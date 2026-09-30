package mql

// expression is one MQL form defined here, and translator rejects every other form.
// ANTLR, parser generator, owns raw parse tree, and this tree stays independent of it.
type expression interface{ position() int }
type node struct{ offset int }

func (n node) position() int { return n.offset }

type literal struct {
	node
	text, value string
	quoted      bool
}
type field struct {
	node
	path string
}
type call struct {
	node
	name string
	args []expression
}
type unary struct {
	node
	op  string
	arg expression
}
type binary struct {
	node
	op          string
	left, right expression
}
type tuple struct {
	node
	items []expression
}
