package mql

import (
	"regexp"

	"cel.dev/cel-go/common/operators"
	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
)

// lowerDynamicIContains ignores case for evidence patterns, same way as for literal patterns.
// MQL's rule for null patterns, from Sublime's strings module docs, is linked below:
// https://docs.sublime.security/docs/strings-module#contains--icontains
func (c *compiler) lowerDynamicIContains(n call, iterator *iteration, depth int) (lowered, *Diagnostic) {
	b := expressionBuilder{c, n.position()}
	source, err := c.lower(n.args[0], iterator, depth+1)
	if err != nil {
		return lowered{}, err
	}
	if source.kind != stringValue && source.kind != nullValue {
		return lowered{}, c.fail(n.args[0], "function source must be a string")
	}
	present, found := b.literal(types.False), b.literal(types.False)
	for _, arg := range n.args[1:] {
		pattern, err := c.lower(arg, iterator, depth+1)
		if err != nil {
			return lowered{}, err
		}
		if pattern.kind == nullValue {
			continue
		}
		if pattern.kind != stringValue {
			return lowered{}, c.fail(arg, "substring argument must be a string or null")
		}
		if literal, ok := arg.(literal); ok && len(literal.value) > maxPatternBytes {
			return lowered{}, c.fail(arg, "pattern exceeds 1024 bytes")
		}
		present = b.call(operators.LogicalOr, present, pattern.present)
		if source.kind != nullValue {
			test := b.call(operators.LogicalAnd, pattern.present, b.call("mql_icontains", source.expr, pattern.expr))
			found = b.call(operators.LogicalOr, found, test)
		}
	}
	if source.kind == nullValue {
		return lowered{kind: booleanValue, expr: b.literal(types.Int(2))}, nil
	}
	c.patterns++
	if c.patterns > 64 {
		return lowered{}, c.fail(n, "too many pattern functions")
	}
	return lowered{kind: booleanValue, expr: b.choose(b.call(operators.LogicalAnd, source.present, present),
		b.choose(found, b.integer(1), b.integer(0)), b.integer(2))}, nil
}

// dynamicSubstringCost assumes one regex step per pattern byte, plus fixed amount.
// Cost covers compiling pattern as well as scanning every byte of input text once.
func dynamicSubstringCost(source, pattern types.String) uint64 {
	return uint64(len(source)+1)*uint64(len(pattern)+4) + uint64(len(pattern)+1)*8
}

func matchDynamicSubstring(a, b ref.Val) ref.Val {
	source, okSource := a.(types.String)
	pattern, okPattern := b.(types.String)
	if !okSource || !okPattern {
		return types.NewErr("expected string arguments")
	}
	if len(pattern) > maxPatternBytes {
		return types.WrapErr(errInputLimit)
	}
	if refused := overBudget(dynamicSubstringCost(source, pattern)); refused != nil {
		return refused
	}
	re, err := regexp.Compile("(?i:" + regexp.QuoteMeta(string(pattern)) + ")")
	if err != nil {
		return types.NewErr("substring compilation failed")
	}
	return types.Bool(re.MatchString(string(source)))
}
