package mql

import (
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/antlr4-go/antlr/v4"
	"github.com/romanornr/angry-carp/mql/internal/syntax"
)

const (
	maxSourceBytes = 16 * 1024
	maxTokens      = 2048
	// MaxDepth bounds nesting shared by parsing and translation.
	MaxDepth = 64
)

// Diagnostic says why rule was rejected and where in original MQL text.
// Offset counts bytes from zero, while Line and Column count characters from one.
type Diagnostic struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Offset  int    `json:"offset"`
	Line    int    `json:"line"`
	Column  int    `json:"column"`
}

// Error formats the diagnostic as line:column: message.
func (d *Diagnostic) Error() string { return fmt.Sprintf("%d:%d: %s", d.Line, d.Column, d.Message) }

// DiagnosticAt builds a diagnostic at a byte offset in its source.
// DiagnosticAt needs a valid byte offset into its source.
func DiagnosticAt(source string, offset int, message string) *Diagnostic {
	line := strings.Count(source[:offset], "\n") + 1
	start := strings.LastIndex(source[:offset], "\n") + 1

	return &Diagnostic{Code: "unsupported_rule", Message: message, Offset: offset, Line: line, Column: utf8.RuneCountInString(source[start:offset]) + 1}
}

// ParseCondition gives each call its own lexer, token stream, parse tree and diagnostics.
// Only expected rule failures are recovered, while programming faults panic.
// Mirrors sigma-go's ParseCondition.
// https://github.com/bradleyjkemp/sigma-go/blob/0c42bd984cf291871b99c4e34f380132bfc5980c/condition_parser.go#L28
func ParseCondition(source string) (root Expression, failure *Diagnostic) {
	defer func() {
		if value := recover(); value != nil {
			if d, ok := value.(*Diagnostic); ok {
				root, failure = nil, d
			} else {
				panic(value)
			}
		}
	}()

	b := &syntaxBuilder{source: source}
	if len(source) > maxSourceBytes {
		b.fail(0, "resource_limit", "source exceeds 16384 bytes")
	}

	if !utf8.ValidString(source) {
		b.fail(0, "unsupported_syntax", "source must be valid UTF-8")
	}

	b.offsets = make([]int, 0, len(source)+1)
	for offset := range source {
		b.offsets = append(b.offsets, offset)
	}
	b.offsets = append(b.offsets, len(source))
	listener := &syntaxListener{DefaultErrorListener: &antlr.DefaultErrorListener{}, builder: b}
	lexer := syntax.NewMQLLexer(antlr.NewInputStream(source))
	lexer.RemoveErrorListeners()
	lexer.AddErrorListener(listener)
	stream := antlr.NewCommonTokenStream(&boundedLexer{Lexer: lexer, builder: b}, antlr.TokenDefaultChannel)
	stream.Fill()
	p := syntax.NewMQLParser(stream)
	p.RemoveErrorListeners()
	p.AddErrorListener(listener)
	p.AddParseListener(&nestingListener{BaseParseTreeListener: &antlr.BaseParseTreeListener{}, builder: b})

	return b.disjunction(p.Start_().Disjunction()), nil
}

type syntaxBuilder struct {
	source  string
	offsets []int // ANTLR rune index to UTF-8 byte offset, including EOF.
}

func (b *syntaxBuilder) fail(offset int, code, message string) {
	d := DiagnosticAt(b.source, offset, message)
	d.Code = code
	panic(d)
}

type boundedLexer struct {
	antlr.Lexer
	builder *syntaxBuilder
	count   int
}

func (l *boundedLexer) NextToken() antlr.Token {
	t := l.Lexer.NextToken()
	if t.GetTokenType() != antlr.TokenEOF {
		l.count++
		if l.count > maxTokens {
			l.builder.fail(l.builder.offsets[t.GetStart()], "resource_limit", "source exceeds 2048 tokens")
		}
	}

	return t
}

// syntaxListener stops at first error, before error recovery can invent usable expression.
// This also covers unsupported clauses inside branches that evaluation would never reach.
type syntaxListener struct {
	*antlr.DefaultErrorListener
	builder *syntaxBuilder
}

func (l *syntaxListener) SyntaxError(_ antlr.Recognizer, _ any, line, column int, message string, _ antlr.RecognitionException) {
	offset, currentLine, currentColumn := len(l.builder.source), 1, 0
	for index, r := range l.builder.source {
		if currentLine == line && currentColumn == column {
			offset = index
			break
		}

		if r == '\n' {
			currentLine, currentColumn = currentLine+1, 0
		} else {
			currentColumn++
		}
	}
	l.builder.fail(offset, "unsupported_syntax", message)
}

// nestingListener limits nesting depth, counted in same way as CEL-Go counts it:
// https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/parser/parser.go#L201-L240
// One counter suffices, since no grammar rule starts by referring to itself.
// Parentheses, calls and each repeated not add one more level of nesting.
type nestingListener struct {
	*antlr.BaseParseTreeListener
	builder *syntaxBuilder
	depth   int
}

func (l *nestingListener) EnterEveryRule(ctx antlr.ParserRuleContext) {
	if ctx.GetRuleIndex() == syntax.MQLParserRULE_negation {
		l.depth++
		if l.depth > MaxDepth {
			l.builder.fail(l.builder.offsets[ctx.GetStart().GetStart()], "resource_limit", "expression nesting exceeds 64 levels")
		}
	}
}

func (l *nestingListener) ExitEveryRule(ctx antlr.ParserRuleContext) {
	if ctx.GetRuleIndex() == syntax.MQLParserRULE_negation {
		l.depth--
	}
}

func (b *syntaxBuilder) disjunction(ctx syntax.IDisjunctionContext) Expression {
	return foldBinary(ctx.AllConjunction(), "or", b.conjunction)
}

func (b *syntaxBuilder) conjunction(ctx syntax.IConjunctionContext) Expression {
	return foldBinary(ctx.AllNegation(), "and", b.negation)
}

func foldBinary[T any](parts []T, op string, build func(T) Expression) Expression {
	result := build(parts[0])
	for _, part := range parts[1:] {
		result = Binary{Node{result.Position()}, op, result, build(part)}
	}

	return result
}

func (b *syntaxBuilder) negation(ctx syntax.INegationContext) Expression {
	if ctx.NOT() != nil {
		return Unary{Node{b.offsets[ctx.GetStart().GetStart()]}, "not", b.negation(ctx.Negation())}
	}
	comparison := ctx.Comparison()

	left := b.primary(comparison.Primary(0))
	// Only the operator is a direct terminal of comparison.
	// Joining its tokens preserves multiword operators across whitespace and comments.
	var words []string

	for _, child := range comparison.GetChildren() {
		if token, ok := child.(antlr.TerminalNode); ok {
			words = append(words, token.GetText())
		}
	}

	if len(words) == 0 {
		return left
	}

	op := strings.Join(words, " ")
	if right := comparison.Primary(1); right != nil {
		return Binary{Node{left.Position()}, op, left, b.primary(right)}
	}

	return Unary{Node{left.Position()}, op, left}
}

func (b *syntaxBuilder) primary(ctx syntax.IPrimaryContext) Expression {
	n := Node{b.offsets[ctx.GetStart().GetStart()]}
	if lit := ctx.Literal(); lit != nil {
		text := lit.GetText()
		if lit.STRING() != nil {
			return Literal{Node: n, Text: text, Quoted: true, Value: b.stringValue(text, n.Offset)}
		}

		return Literal{Node: n, Text: text}
	}
	var args []Expression

	if arguments := ctx.Arguments(); arguments != nil {
		for _, arg := range arguments.AllDisjunction() {
			args = append(args, b.disjunction(arg))
		}
	}

	if paths := ctx.AllPATH(); len(paths) != 0 {
		path := paths[0].GetText()
		if ctx.LBRACKET() != nil {
			path += "[" + ctx.INTEGER().GetText() + "]" + paths[1].GetText()
		}

		if ctx.LPAREN() != nil {
			return Call{n, path, args}
		}

		return Field{n, path}
	}

	if len(args) == 1 {
		return args[0]
	}

	return Tuple{n, args}
}

// stringValue decodes MQL string escapes, which differ from JSON and Go escapes.
// Lexer checks each escape form, and this decoder rejects invalid characters.
// https://docs.sublime.security/docs/syntax#escape-sequences
func (b *syntaxBuilder) stringValue(raw string, offset int) string {
	text := raw[1 : len(raw)-1]
	if raw[0] == '\'' {
		return strings.ReplaceAll(text, "''", "'")
	}
	var out strings.Builder

	for i := 0; i < len(text); i++ {
		if text[i] != '\\' {
			out.WriteByte(text[i])
			continue
		}

		i++
		switch text[i] {
		case 'r':
			out.WriteByte('\r')
		case 'n':
			out.WriteByte('\n')
		case 't':
			out.WriteByte('\t')
		case 'u':
			end := i + 2 + strings.IndexByte(text[i+2:], '}')

			value, err := strconv.ParseUint(text[i+2:end], 16, 32)
			if err != nil || value == 0 || !utf8.ValidRune(rune(value)) {
				b.fail(offset+i, "unsupported_syntax", "Unicode escape requires a nonzero Unicode scalar value")
			}
			out.WriteRune(rune(value))
			i = end
		default:
			out.WriteByte(text[i])
		}
	}

	return out.String()
}
