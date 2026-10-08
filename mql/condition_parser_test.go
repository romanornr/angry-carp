package mql_test

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/romanornr/angry-carp/mql/evaluator"

	"github.com/romanornr/angry-carp/mql"
)

func compileSource(source string) (*evaluator.Program, *mql.Diagnostic) {
	condition, diagnostic := mql.ParseCondition(source)
	if diagnostic != nil {
		return nil, diagnostic
	}

	return evaluator.Compile(mql.Rule{ID: "test", Name: "test", Source: source, Revision: "test", Path: "test.yml", Condition: condition})
}

func compile(t *testing.T, source string) *evaluator.Program {
	t.Helper()

	program, diagnostic := compileSource(source)
	if diagnostic != nil {
		t.Fatal(diagnostic)
	}

	return program
}

// Examples exercise the public compiler and evaluator, not ANTLR tree shapes.
// https://docs.sublime.security/docs/syntax
func TestMQLGrammarAndEscapes(t *testing.T) {
	cases := []struct{ source, want string }{
		{`true or false and false`, "match"},
		{`(true or false) and false`, "no_match"},
		{`not 'a' == 'b' and true`, "match"},
		{`not ('a' != 'b')`, "no_match"},
		{`not null is null`, "no_match"},
		{`'a' not in ('b', 'c')`, "match"},
		{`('a') in ('b', ('a'))`, "match"},
		{`"it\'s" == 'it''s'`, "match"},
		{`"a\"b\\c" == 'a"b\c'`, "match"},
		{`"\u{0398}\u{0001f4ec}" == 'Θ📬'`, "match"},
		{`"\u{0a}" == "\n"`, "match"},
		{`"\r\t" == "\u{0d}\u{09}"`, "match"},
		{`'\n' == "\n"`, "no_match"},
		{"'line\nline' == \"line\\nline\"", "match"},
		{`'' == ""`, "match"},
		{`'a//b' == 'a//b' // trailing comment`, "match"},
		{"true // comment\r\nand not false", "match"},
	}
	for _, tc := range cases {
		t.Run(tc.source, func(t *testing.T) {
			result, _ := compile(t, tc.source).Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)
			if got := result.Outcome().Kind(); got != tc.want {
				t.Fatalf("got %s, want %s", got, tc.want)
			}
		})
	}
}

func TestRejectWholeRuleOnSyntaxFailure(t *testing.T) {
	for _, source := range []string{
		`true or $org_domains`, `false and profile.by_sender().solicited`,
		`true or 1`, `true or 'a' =~ 'A'`, `true or 'x'[0] == 'x'`,
		`true false`, `true and`, `()`, `true or ('a',)`, `strings.contains('a',)`,
		`true OR false`, `TRUE`, `true /* comment */`, "`true`", "'unterminated",
		`"\u0041" == 'A'`, `"\x41" == 'A'`, `"\b" == ''`, `"\f" == ''`, `"\/" == '/'`,
		`"\u{1}" == ''`, `"\u{000000041}" == ''`, `"\u{00}" == ''`,
		`"\u{d800}" == ''`, `"\u{110000}" == ''`, `"\u{ffffffff}" == ''`,
		"\"a\n b\" == ''", "true\xff", `sender..display_name == ''`,
	} {
		t.Run(source, func(t *testing.T) {
			p, d := compileSource(source)
			// Uppercase TRUE is a syntactically valid identifier, but not a supported field.
			want := "unsupported_syntax"
			if source == "TRUE" || source == "true or 1" {
				want = "unsupported_rule"
			}

			if p != nil || d == nil || d.Code != want || d.Message == "" {
				t.Fatalf("program=%v diagnostic=%#v; want %s", p, d, want)
			}
		})
	}
}

func TestParserLimitsIncludeUnaryAndCallNesting(t *testing.T) {
	for _, source := range []string{
		"true" + strings.Repeat(" ", 16380),
		strings.Repeat("(", 63) + "true" + strings.Repeat(")", 63),
		strings.Repeat("not ", 62) + "true",
	} {
		result, _ := compile(t, source).Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)
		if got := result.Outcome().Kind(); got != "match" {
			t.Fatalf("boundary expression: %s", got)
		}
	}
	// Exactly 2,048 emitted tokens, without a deep binary tree in the translator.
	atLimit := "not '' in (" + strings.Repeat("'',", 1021) + "'')"

	result, _ := compile(t, atLimit).Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)
	if got := result.Outcome().Kind(); got != "no_match" {
		t.Fatalf("token boundary: %s", got)
	}

	for _, source := range []string{
		"true" + strings.Repeat(" ", 16381),
		"'' in (" + strings.Repeat("'',", 1022) + "'')",
		strings.Repeat("(", 64) + "true" + strings.Repeat(")", 64),
		strings.Repeat("not ", 64) + "true",
		strings.Repeat("strings.contains(", 64) + "'x'" + strings.Repeat(",'x')", 64),
	} {
		p, d := compileSource(source)
		if p != nil || d == nil || d.Code != "resource_limit" {
			t.Fatalf("program=%v diagnostic=%#v; want resource_limit", p, d)
		}
	}
}

func TestSyntaxDiagnosticUsesByteOffsetAndUnicodeColumn(t *testing.T) {
	cases := []struct {
		source               string
		offset, line, column int
	}{
		{"'é' == 'é'\n and @", 18, 2, 6},
		{"'é' == 'é' and", 16, 1, 15},
		{"true\r\n and @", 11, 2, 6},
	}
	for _, tc := range cases {
		p, d := compileSource(tc.source)
		if p != nil || d == nil || d.Code != "unsupported_syntax" || d.Offset != tc.offset || d.Line != tc.line || d.Column != tc.column {
			t.Fatalf("%q: %#v", tc.source, d)
		}
	}
}

func TestConcurrentCompilationKeepsParserStateSeparate(t *testing.T) {
	var work sync.WaitGroup
	for i := 0; i < 32; i++ {
		work.Add(1)
		go func() {
			defer work.Done()

			p, d := compileSource(`"\u{1f4ec}" == '📬' and not false`)
			if d != nil {
				t.Error(d)
				return
			}

			result, _ := p.Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)
			if got := result.Outcome().Kind(); got != "match" {
				t.Errorf("concurrent result: %s", got)
			}
		}()
	}
	work.Wait()
}

func FuzzCompileBoundedMQL(f *testing.F) {
	for _, source := range []string{"true", "true and (", `"\u{ffffffff}" == ''`, strings.Repeat("not ", 70) + "true", "'é' == 'é'", "true\xff"} {
		f.Add(source)
	}
	f.Fuzz(func(t *testing.T, source string) {
		p, d := compileSource(source)
		if d != nil {
			if p != nil || d.Offset < 0 || d.Offset > len(source) || d.Line < 1 || d.Column < 1 {
				t.Fatalf("invalid diagnostic: %#v", d)
			}

			return
		}

		result, _ := p.Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)
		switch result.Outcome().Kind() {
		case "match", "no_match", "null", "incomplete", "evaluation_error":
		default:
			t.Fatal("missing evaluation outcome")
		}
	})
}
