package mql

// Expression is one MQL form in the public tree that package evaluator lowers.
// ANTLR owns the raw parse tree and this tree stays independent of it, as in sigma-go's ast.go.
// Compile accepts an unmodified parser-produced Condition with the exact Source used to parse it, normally from a successful ParseRule.
// Hand-built, mutated or foreign Expression implementations and mismatched Source are outside the contract.
type Expression interface{ Position() int }

// Node holds the byte offset of an MQL form.
type Node struct{ Offset int }

// Position returns the byte offset in the original source.
func (n Node) Position() int { return n.Offset }

// Literal is a string, integer, boolean or null literal.
type Literal struct {
	Node
	Text, Value string
	Quoted      bool
}

// Field is a source field path.
type Field struct {
	Node
	Path string
}

// Call is a function name and its arguments.
type Call struct {
	Node
	Name string
	Args []Expression
}

// Unary is an operator with one argument.
type Unary struct {
	Node
	Op  string
	Arg Expression
}

// Binary is an operator with left and right arguments.
type Binary struct {
	Node
	Op          string
	Left, Right Expression
}

// Tuple is a list of expressions.
type Tuple struct {
	Node
	Items []Expression
}
