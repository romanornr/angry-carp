package evaluator

// Translates MQL syntax into CEL's expression tree using CEL-Go's public building blocks.
// Those same public building blocks also power policy composer inside CEL-Go itself:
// https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/common/ast/factory.go#L20-L103
// https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/policy/composer.go#L158-L180
// MQL translation below is original code, written without any Sublime compiler source.
import (
	"fmt"
	"regexp"
	"regexp/syntax"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"cel.dev/cel-go/cel"
	"cel.dev/cel-go/common/ast"
	"cel.dev/cel-go/common/operators"
	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
	"github.com/romanornr/angry-carp/mql"
)

const maxCELNodes = 16_384
const maxPatternBytes = 1024

type valueKind uint8

const (
	booleanValue valueKind = iota
	stringValue
	nullValue
	linksValue
	tupleValue
	integerValue
	stringsValue
	stringListsValue
	queryValue
)

type iteration struct {
	name string
	kind valueKind
}

type lowered struct {
	kind    valueKind
	expr    ast.Expr
	present ast.Expr
	items   []ast.Expr
}

type witnessProgram struct {
	offset  int
	program cel.Program
}
type witnessExpression struct {
	offset int
	expr   ast.Expr
}

// Requirements are computed from all branches, including dead branches.
type Requirements struct {
	Fields    []string `json:"fields"`
	Functions []string `json:"functions"`
}

type compiler struct {
	source            string
	fields, functions map[string]bool
	options           []cel.EnvOption
	witnesses         []witnessExpression
	patterns          int
	quantifiers       int
	patternCosts      functionCost
	factory           ast.ExprFactory
	sourceInfo        *ast.SourceInfo
	nextID            int64
}

func (c *compiler) fail(e mql.Expression, message string) *mql.Diagnostic {
	return mql.DiagnosticAt(c.source, e.Position(), message)
}

// expressionBuilder tags generated expressions with their place in original MQL text.
// CEL counts that place in characters, while MQL diagnostics count it in bytes.
type expressionBuilder struct {
	compiler *compiler
	offset   int
}

func (b expressionBuilder) id() int64 {
	c := b.compiler
	c.nextID++
	offset := int32(utf8.RuneCountInString(c.source[:b.offset]))
	c.sourceInfo.SetOffsetRange(c.nextID, ast.OffsetRange{Start: offset, Stop: offset})

	return c.nextID
}
func (b expressionBuilder) literal(value ref.Val) ast.Expr {
	return b.compiler.factory.NewLiteral(b.id(), value)
}
func (b expressionBuilder) ident(name string) ast.Expr {
	return b.compiler.factory.NewIdent(b.id(), name)
}
func (b expressionBuilder) call(name string, args ...ast.Expr) ast.Expr {
	return b.compiler.factory.NewCall(b.id(), name, args...)
}
func (b expressionBuilder) list(items ...ast.Expr) ast.Expr {
	return b.compiler.factory.NewList(b.id(), items, nil)
}
func (b expressionBuilder) truth(value lowered) (ast.Expr, bool) {
	if value.kind == nullValue {
		return b.literal(types.Int(2)), true
	}

	return value.expr, value.kind == booleanValue
}

func (c *compiler) lower(e mql.Expression, iterator *iteration, depth int) (lowered, *mql.Diagnostic) {
	if depth > mql.MaxDepth || c.nextID > maxCELNodes {
		return lowered{}, c.fail(e, "generated expression exceeds node or depth limit")
	}
	b := expressionBuilder{c, e.Position()}
	lower := func(e mql.Expression) (lowered, *mql.Diagnostic) { return c.lower(e, iterator, depth+1) }
	boolean := func(expr ast.Expr) lowered { return lowered{kind: booleanValue, expr: expr} }
	truth := func(test ast.Expr) ast.Expr {
		return b.call(operators.Conditional, test, b.literal(types.Int(1)), b.literal(types.Int(0)))
	}

	switch n := e.(type) {
	case mql.Literal:
		if n.Quoted {
			return lowered{kind: stringValue, expr: b.literal(types.String(n.Value)), present: b.literal(types.True)}, nil
		}

		switch n.Text {
		case "true":
			return boolean(b.literal(types.Int(1))), nil
		case "false":
			return boolean(b.literal(types.Int(0))), nil
		case "null":
			return lowered{kind: nullValue}, nil
		default:
			value, err := strconv.ParseInt(n.Text, 10, 64)
			if err != nil {
				return lowered{}, c.fail(e, "integer exceeds int64 range")
			}

			return lowered{kind: integerValue, expr: b.literal(types.Int(value)), present: b.literal(types.True)}, nil
		}
	case mql.Field:
		if kind, ok := rootFields[n.Path]; ok {
			c.fields[n.Path] = true
			key := b.literal(types.String(n.Path))

			switch kind {
			case booleanValue:
				return boolean(b.call(operators.Index, b.ident("truths"), key)), nil
			case linksValue:
				return lowered{kind: linksValue, expr: b.ident("links"), present: b.ident("links_present")}, nil
			default:
				return lowered{kind: stringValue, expr: b.call(operators.Index, b.ident("fields"), key),
					present: b.call(operators.In, b.literal(types.String(n.Path)), b.ident("fields"))}, nil
			}
		}

		if iterator != nil && iterator.kind == stringsValue && n.Path == "." {
			return lowered{kind: stringValue, expr: b.ident(iterator.name), present: b.literal(types.True)}, nil
		}

		path := strings.TrimPrefix(n.Path, ".")
		if kind, ok := linkFields[path]; ok && iterator != nil && iterator.kind == linksValue && path != n.Path {
			c.fields["body.links[]."+path] = true

			if kind == queryValue {
				return lowered{kind: queryValue, expr: b.call(operators.Index, b.ident("queries"), b.call(operators.Index, b.ident(iterator.name), b.literal(types.String("@id")))),
					present: b.call(operators.In, b.literal(types.String("@query")), b.ident(iterator.name))}, nil
			}

			return lowered{kind: stringValue, expr: b.call(operators.Index, b.ident(iterator.name), b.literal(types.String(path))),
				present: b.call(operators.In, b.literal(types.String(path)), b.ident(iterator.name))}, nil
		}

		return lowered{}, c.fail(e, "unsupported field or iterator scope: "+n.Path)
	case mql.Tuple:
		result := lowered{kind: tupleValue}

		for _, item := range n.Items {
			lit, ok := item.(mql.Literal)
			if !ok || !lit.Quoted {
				return lowered{}, c.fail(item, "tuples require literal strings in this subset")
			}
			result.items = append(result.items, b.literal(types.String(lit.Value)))
		}

		return result, nil
	case mql.Unary:
		arg, err := lower(n.Arg)
		if err != nil {
			return lowered{}, err
		}

		if n.Op == "is null" || n.Op == "is not null" {
			if arg.kind == tupleValue || arg.kind == queryValue || arg.kind == stringsValue || arg.kind == stringListsValue {
				return lowered{}, c.fail(e, "null test requires a scalar or body.links")
			}

			present := arg.present
			if arg.kind == nullValue {
				present = b.literal(types.False)
			}

			if arg.kind == booleanValue {
				present = b.call(operators.NotEquals, arg.expr, b.literal(types.Int(2)))
			}

			if n.Op == "is null" {
				present = b.call(operators.LogicalNot, present)
			}

			return boolean(truth(present)), nil
		}

		value, ok := b.truth(arg)
		if !ok {
			return lowered{}, c.fail(e, "not requires a boolean")
		}

		return boolean(b.not(value)), nil
	case mql.Binary:
		left, err := lower(n.Left)
		if err != nil {
			return lowered{}, err
		}

		right, err := lower(n.Right)
		if err != nil {
			return lowered{}, err
		}

		if n.Op == "and" || n.Op == "or" {
			a, okA := b.truth(left)

			rightExpr, okB := b.truth(right)
			if !okA || !okB {
				return lowered{}, c.fail(e, n.Op+" requires booleans")
			}

			return boolean(b.logic(n.Op, a, rightExpr)), nil
		}

		if n.Op == "in" || n.Op == "not in" {
			if (left.kind != stringValue && left.kind != nullValue) || right.kind != tupleValue {
				return lowered{}, c.fail(e, "membership requires a string and a literal string tuple")
			}

			if left.kind == nullValue {
				return lowered{kind: booleanValue, expr: b.literal(types.Int(2))}, nil
			}

			test := b.call(operators.In, left.expr, b.list(right.items...))
			if n.Op == "not in" {
				test = b.call(operators.LogicalNot, test)
			}

			return boolean(b.call(operators.Conditional, left.present, truth(test), b.literal(types.Int(2)))), nil
		}

		if n.Op == "<=" && ((left.kind != integerValue && left.kind != nullValue) || (right.kind != integerValue && right.kind != nullValue)) {
			return lowered{}, c.fail(e, "<= requires integers")
		}

		if left.kind == nullValue || right.kind == nullValue {
			for _, value := range []lowered{left, right} {
				switch value.kind {
				case booleanValue, stringValue, integerValue, nullValue:
				default:
					return lowered{}, c.fail(e, "equality requires scalars")
				}
			}

			return lowered{kind: booleanValue, expr: b.literal(types.Int(2))}, nil
		}

		if left.kind != right.kind || left.kind != stringValue && left.kind != booleanValue && left.kind != integerValue {
			return lowered{}, c.fail(e, "comparison requires scalars of the same type")
		}

		if n.Op == "<=" && left.kind != integerValue {
			return lowered{}, c.fail(e, "<= requires integers")
		}

		if left.kind == booleanValue {
			equal := b.equal(left.expr, right.expr)
			if n.Op == "!=" {
				equal = b.not(equal)
			}

			return boolean(equal), nil
		}

		op := operators.Equals
		if n.Op == "<=" {
			op = operators.LessEquals
		}

		if n.Op == "!=" {
			op = operators.NotEquals
		}

		return boolean(b.call(operators.Conditional, b.call(operators.LogicalAnd, left.present, right.present),
			truth(b.call(op, left.expr, right.expr)), b.literal(types.Int(2)))), nil
	case mql.Call:
		c.functions[n.Name] = true
		switch n.Name {
		case "strings.scan_base64":
			return c.lowerBase64(n, iterator, depth)
		case "any":
			return c.lowerAny(n, iterator, depth)
		case "keys", "values", "flatten", "length":
			return c.lowerCollection(n, iterator, depth)
		default:
			return c.lowerPattern(n, iterator, depth)
		}
	default:
		return lowered{}, c.fail(e, "unsupported expression")
	}
}

// patternFunctions turn one literal argument into Go RE2 syntax, the regex flavour Sublime documents.
// Sublime's regex functions and strings.ilike wildcards match line breaks, observed on 2026-10-03. The s flag copies that.
// https://docs.sublime.security/docs/regex-module
var patternFunctions = map[string]func(string) string{
	"strings.contains":   regexp.QuoteMeta,
	"strings.icontains":  func(p string) string { return "(?i:" + regexp.QuoteMeta(p) + ")" },
	"strings.ends_with":  func(p string) string { return regexp.QuoteMeta(p) + `\z` },
	"strings.iends_with": func(p string) string { return "(?i:" + regexp.QuoteMeta(p) + `)\z` },
	"strings.ilike":      func(p string) string { return `(?is:\A` + wildcards(p) + `\z)` },
	"regex.contains":     func(p string) string { return "(?s:" + p + ")" },
	"regex.icontains":    func(p string) string { return "(?is:" + p + ")" },
	"regex.imatch":       func(p string) string { return `(?is:\A(?:` + p + `)\z)` },
}

// wildcards reads strings.ilike pattern, where * is any text and ? one character.
// Sublime reads every other character literally, including [, { and backslash.
func wildcards(pattern string) string {
	var out strings.Builder

	for _, r := range pattern {
		switch r {
		case '*':
			out.WriteString(".*")
		case '?':
			out.WriteString(".")
		default:
			out.WriteString(regexp.QuoteMeta(string(r)))
		}
	}

	return out.String()
}

func (c *compiler) lowerPattern(n mql.Call, iterator *iteration, depth int) (lowered, *mql.Diagnostic) {
	b := expressionBuilder{c, n.Position()}

	build, ok := patternFunctions[n.Name]
	if !ok {
		return lowered{}, c.fail(n, "unsupported function: "+n.Name)
	}

	if len(n.Args) < 2 || len(n.Args) > 33 {
		return lowered{}, c.fail(n, "function requires a source and 1 to 32 patterns")
	}

	if n.Name == "strings.icontains" {
		for _, arg := range n.Args[1:] {
			if _, literal := arg.(mql.Literal); !literal {
				return c.lowerDynamicIContains(n, iterator, depth)
			}
		}
	}

	source, err := c.lower(n.Args[0], iterator, depth+1)
	if err != nil {
		return lowered{}, err
	}

	if source.kind != stringValue && source.kind != nullValue {
		return lowered{}, c.fail(n.Args[0], "function source must be a string")
	}
	var patterns []*regexp.Regexp
	var patternWork uint64
	miss := types.Int(0)

	for _, arg := range n.Args[1:] {
		lit, ok := arg.(mql.Literal)
		if !ok || !lit.Quoted && lit.Text != "null" {
			return lowered{}, c.fail(arg, "dynamic patterns are not supported")
		}

		// Sublime fails on null pattern in regex functions and strings.ilike.
		// Other string functions turn a miss into null instead, observed on 2026-10-03.
		if !lit.Quoted {
			if strings.HasPrefix(n.Name, "regex.") || n.Name == "strings.ilike" {
				return lowered{}, c.fail(arg, n.Name+" fails on null pattern")
			}
			miss = types.Int(2)

			continue
		}

		if len(lit.Value) > maxPatternBytes {
			return lowered{}, c.fail(arg, "pattern exceeds 1024 bytes")
		}
		pattern := build(lit.Value)

		tree, parseErr := syntax.Parse(pattern, syntax.Perl)
		if parseErr != nil {
			return lowered{}, c.fail(arg, "invalid regular expression: "+parseErr.Error())
		}

		program, compileErr := syntax.Compile(tree.Simplify())
		if compileErr != nil || len(program.Inst) > 4096 {
			return lowered{}, c.fail(arg, "regular expression exceeds program limit")
		}

		re, err := regexp.Compile(pattern)
		if err != nil {
			return lowered{}, c.fail(arg, "invalid regular expression")
		}
		patterns = append(patterns, re)
		patternWork += uint64(len(program.Inst))
	}

	if source.kind == nullValue || len(patterns) == 0 {
		return lowered{kind: booleanValue, expr: b.literal(types.Int(2))}, nil
	}
	name := fmt.Sprintf("mql_pattern_%d", c.patterns)

	c.patterns++
	if c.patterns > 64 {
		return lowered{}, c.fail(n, "too many pattern functions")
	}
	c.patternCosts[name+"_string"] = patternWork
	c.options = append(c.options, cel.Function(name, cel.Overload(name+"_string", []*cel.Type{cel.StringType}, cel.BoolType,
		cel.UnaryBinding(func(value ref.Val) ref.Val {
			text, ok := value.(types.String)
			if !ok {
				return types.NewErr("expected string")
			}

			if refused := overBudget(uint64(len(text)+1) * patternWork); refused != nil {
				return refused
			}

			for _, pattern := range patterns {
				if pattern.MatchString(string(text)) {
					return types.True
				}
			}

			return types.False
		}))))

	return lowered{kind: booleanValue, expr: b.call(operators.Conditional, source.present,
		b.call(operators.Conditional, b.call(name, source.expr), b.literal(types.Int(1)), b.literal(miss)), b.literal(types.Int(2)))}, nil
}

func keys(set map[string]bool) []string {
	result := make([]string, 0, len(set))
	for key := range set {
		result = append(result, key)
	}
	sort.Strings(result)

	return result
}

// supportedRelativeFields are read inside body.links.
var supportedRelativeFields = map[string]bool{}

func init() {
	for path := range linkFields {
		supportedRelativeFields["."+path] = true
	}
}

// SupportsField reports whether the evaluator supports a field path.
func SupportsField(path string) bool {
	if strings.HasPrefix(path, ".") {
		return supportedRelativeFields[path]
	}
	_, ok := rootFields[path]

	return ok
}
