package mql

// MQL truth values are CEL ints: 0 false, 1 true, 2 null.
// MQL null logic differs from CEL null, so each operation is built from CEL's
// own lazy conditionals rather than custom functions, which receive every
// argument already evaluated. A false left operand of "and" therefore skips the right.
// https://docs.sublime.security/docs/null-handling
import (
	"fmt"

	"cel.dev/cel-go/cel"
	"cel.dev/cel-go/common/ast"
	"cel.dev/cel-go/common/operators"
	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
)

type functionCost map[string]uint64

func (costs functionCost) CallCost(_ string, overload string, args []ref.Val, _ ref.Val) *uint64 {
	if overload == "mql_icontains_string_string" && len(args) == 2 {
		source, okSource := args[0].(types.String)
		pattern, okPattern := args[1].(types.String)
		if okSource && okPattern {
			cost := dynamicSubstringCost(source, pattern)
			return &cost
		}
	}
	if factor, ok := costs[overload]; ok && len(args) == 1 {
		if text, ok := args[0].(types.String); ok {
			cost := uint64(len(text)+1) * factor
			return &cost
		}
	}
	return nil
}

func environmentOptions() []cel.EnvOption {
	return []cel.EnvOption{
		cel.Function("mql_icontains", cel.Overload("mql_icontains_string_string",
			[]*cel.Type{cel.StringType, cel.StringType}, cel.BoolType, cel.BinaryBinding(matchDynamicSubstring))),
		cel.Variable("fields", cel.MapType(cel.StringType, cel.StringType)),
		cel.Variable("truths", cel.MapType(cel.StringType, cel.IntType)),
		cel.Variable("queries", cel.MapType(cel.StringType, cel.MapType(cel.StringType, cel.ListType(cel.StringType)))),
		cel.Variable("links", cel.ListType(cel.MapType(cel.StringType, cel.StringType))),
		cel.Variable("links_present", cel.BoolType),
	}
}

func (b expressionBuilder) integer(value int64) ast.Expr { return b.literal(types.Int(value)) }

func (b expressionBuilder) is(value ast.Expr, truth int64) ast.Expr {
	return b.call(operators.Equals, value, b.integer(truth))
}

func (b expressionBuilder) choose(test, yes, no ast.Expr) ast.Expr {
	return b.call(operators.Conditional, test, yes, no)
}

// Bind evaluates init once and names it within body, as CEL's cel.bind macro does.
// https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/ext/bindings.go#L170-L190
// Body receives a constructor so each use of the name is its own expression node.
func (b expressionBuilder) bind(name string, init ast.Expr, body func(func() ast.Expr) ast.Expr) ast.Expr {
	use := func() ast.Expr { return b.ident(name) }
	return b.compiler.factory.NewComprehension(b.id(), b.list(), "#unused", name, init,
		b.literal(types.False), use(), body(use))
}

// Logic evaluates the right operand only when the left does not decide the result.
// For "and", false decides and true is neutral; "or" swaps them.
func (b expressionBuilder) logic(op string, left, right ast.Expr) ast.Expr {
	decides, neutral := int64(0), int64(1)
	if op == "or" {
		decides, neutral = 1, 0
	}
	id := b.id()
	return b.bind(fmt.Sprintf("@left_%d", id), left, func(x func() ast.Expr) ast.Expr {
		return b.choose(b.is(x(), decides), b.integer(decides),
			b.bind(fmt.Sprintf("@right_%d", id), right, func(y func() ast.Expr) ast.Expr {
				return b.choose(b.is(y(), decides), b.integer(decides),
					b.choose(b.is(x(), neutral), y(), b.integer(2)))
			}))
	})
}

// Truth tables indexed by operand, so each operand appears once in the tree.
func (b expressionBuilder) not(value ast.Expr) ast.Expr {
	return b.call(operators.Index, b.list(b.integer(1), b.integer(0), b.integer(2)), value)
}

func (b expressionBuilder) equal(left, right ast.Expr) ast.Expr {
	row := func(values ...int64) ast.Expr {
		items := make([]ast.Expr, len(values))
		for i, value := range values {
			items[i] = b.integer(value)
		}
		return b.list(items...)
	}
	table := b.list(row(1, 0, 2), row(0, 1, 2), row(2, 2, 2))
	return b.call(operators.Index, b.call(operators.Index, table, left), right)
}

// Exists stops at the first true predicate, following CEL's exists macro.
// Null predicate results count as false, as Sublime's API does for any.
// https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/parser/macro.go#L578-L583
func (b expressionBuilder) exists(input ast.Expr, name string, predicate ast.Expr) ast.Expr {
	accumulator := "@exists_" + name
	found := b.compiler.factory.NewComprehension(b.id(), input, name, accumulator, b.literal(types.False),
		b.call(operators.NotStrictlyFalse, b.call(operators.LogicalNot, b.ident(accumulator))),
		b.call(operators.LogicalOr, b.ident(accumulator), b.is(predicate, 1)), b.ident(accumulator))
	return b.choose(found, b.integer(1), b.integer(0))
}
