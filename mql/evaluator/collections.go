package evaluator

import (
	"fmt"

	"cel.dev/cel-go/cel"
	"cel.dev/cel-go/common/ast"
	"cel.dev/cel-go/common/operators"
	"cel.dev/cel-go/common/types"
	"github.com/romanornr/angry-carp/mql"
)

// lowerAny turns MQL any(list, condition) into loop, and each step counts against cost limit.
// Each nested any gets separate loop variable, and each loop stops at first matching item, like CEL's exists macro.
// https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/parser/macro.go#L578-L583
// Only top-level any over body.links reports matching links, collected by second pass like CEL's map macro.
// https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/parser/macro.go#L517-L525
func (c *compiler) lowerAny(n mql.Call, array lowered, outer *iteration, depth int) (lowered, *mql.Diagnostic) {
	if array.kind != linksValue && array.kind != stringsValue {
		return lowered{}, c.fail(n, "any requires supported links or strings")
	}

	if array.kind == linksValue && outer != nil {
		return lowered{}, c.fail(n, "nested link collections are not supported")
	}

	c.quantifiers++
	if c.quantifiers > 16 {
		return lowered{}, c.fail(n, "too many quantifiers")
	}
	scope := &iteration{name: fmt.Sprintf("item_%d", c.quantifiers), kind: array.kind}

	predicate, err := c.lower(n.Args[1], scope, depth+1)
	if err != nil {
		return lowered{}, err
	}
	b := expressionBuilder{c, n.Position()}

	pred, ok := b.truth(predicate)
	if !ok {
		return lowered{}, c.fail(n.Args[1], "any predicate must be boolean")
	}

	if array.kind == linksValue {
		c.witnesses = append(c.witnesses, witnessExpression{n.Offset, b.collect(array.expr, scope.name, b.list(pred))})
	}

	return lowered{kind: booleanValue, expr: b.choose(array.present, b.exists(array.expr, scope.name, pred), b.integer(0))}, nil
}

func (b expressionBuilder) collect(input ast.Expr, name string, values ast.Expr) ast.Expr {
	accumulator := "@result_" + name

	return b.compiler.factory.NewComprehension(b.id(), input, name, accumulator, b.list(), b.literal(types.True),
		b.call(operators.Add, b.ident(accumulator), values), b.ident(accumulator))
}

// lowerCollection handles functions with one input that return a collection or its size.
// Empty query maps become empty arrays, so length is 0 and any is false.
// Arbitrary JSON, and arrays that mix element types, remain unsupported.
func (c *compiler) lowerCollection(n mql.Call, input lowered) (lowered, *mql.Diagnostic) {
	b := expressionBuilder{c, n.Position()}

	if n.Name == "strings.scan_base64" {
		if input.kind == nullValue {
			return lowered{kind: stringsValue, expr: b.list(), present: b.literal(types.True)}, nil
		}

		if input.kind != stringValue {
			return lowered{}, c.fail(n, "scan_base64 requires a string")
		}
		c.patternCosts["mql_scan_base64_string"] = 8
		c.options = append(c.options, cel.Function("mql_scan_base64", cel.Overload("mql_scan_base64_string", []*cel.Type{cel.StringType}, cel.ListType(cel.StringType), cel.UnaryBinding(scanBase64))))

		return lowered{kind: stringsValue, expr: b.choose(input.present, b.call("mql_scan_base64", input.expr), b.list()), present: b.literal(types.True)}, nil
	}

	name := fmt.Sprintf("entry_%d", b.id())

	switch n.Name {
	case "keys", "values":
		if input.kind != queryValue {
			return lowered{}, c.fail(n, "keys and values require a supported map")
		}

		item, kind := b.ident(name), stringsValue
		if n.Name == "values" {
			item = b.call(operators.Index, input.expr, item)
			kind = stringListsValue
		}

		return lowered{kind: kind, expr: b.collect(input.expr, name, b.list(item)), present: input.present}, nil
	case "flatten":
		if input.kind != stringListsValue {
			return lowered{}, c.fail(n, "flatten requires arrays of string arrays")
		}

		return lowered{kind: stringsValue, expr: b.collect(input.expr, name, b.ident(name)), present: input.present}, nil
	case "length":
		if input.kind != linksValue && input.kind != stringsValue && input.kind != stringListsValue && input.kind != queryValue {
			return lowered{}, c.fail(n, "length requires a supported collection")
		}

		return lowered{kind: integerValue, expr: b.choose(input.present, b.call("size", input.expr), b.integer(0)), present: b.literal(types.True)}, nil
	default:
		return lowered{}, c.fail(n, "unsupported collection function")
	}
}
