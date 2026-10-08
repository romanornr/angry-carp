package evaluator

import (
	"regexp"

	"cel.dev/cel-go/common/operators"
	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
	"github.com/romanornr/angry-carp/mql"
)

// lowerDynamicIContains ignores case for evidence patterns, same way as for literal patterns.
// Any match is true. Otherwise a null pattern makes result null, as Sublime returned on 2026-10-03.
// https://docs.sublime.security/docs/strings-module#contains--icontains
func (c *compiler) lowerDynamicIContains(n mql.Call, iterator *iteration, depth int) (lowered, *mql.Diagnostic) {
	b := expressionBuilder{c, n.Position()}

	source, err := c.lower(n.Args[0], iterator, depth+1)
	if err != nil {
		return lowered{}, err
	}

	if source.kind != stringValue && source.kind != nullValue {
		return lowered{}, c.fail(n.Args[0], "function source must be a string")
	}
	allPresent, found := b.literal(types.True), b.literal(types.False)

	for _, arg := range n.Args[1:] {
		pattern, err := c.lower(arg, iterator, depth+1)
		if err != nil {
			return lowered{}, err
		}

		if pattern.kind == nullValue {
			allPresent = b.literal(types.False)
			continue
		}

		if pattern.kind != stringValue {
			return lowered{}, c.fail(arg, "substring argument must be a string or null")
		}

		if literal, ok := arg.(mql.Literal); ok && len(literal.Value) > maxPatternBytes {
			return lowered{}, c.fail(arg, "pattern exceeds 1024 bytes")
		}

		allPresent = b.call(operators.LogicalAnd, allPresent, pattern.present)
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

	return lowered{kind: booleanValue, expr: b.choose(source.present,
		b.choose(found, b.integer(1), b.choose(allPresent, b.integer(0), b.integer(2))), b.integer(2))}, nil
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
