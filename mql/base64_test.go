package mql_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/romanornr/angry-carp/mql"
)

func TestBase64ReferenceResults(t *testing.T) {
	data, err := os.ReadFile("testdata/wordpress/base64-reference.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name, Source string
		Decoded      []string
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		t.Run(tc.Name, func(t *testing.T) {
			source := fmt.Sprintf("length(%s) == %d", tc.Source, len(tc.Decoded))
			for _, decoded := range tc.Decoded {
				source += " and any(" + tc.Source + ", . == '" + strings.ReplaceAll(decoded, "'", "''") + "')"
			}
			got := compile(t, source).Evaluate(context.Background(), mql.Evidence{}).Outcome()
			if got.Kind() != "match" {
				t.Fatalf("reference mismatch: %#v; %s", got, source)
			}
		})
	}
	for _, source := range []string{`length(strings.scan_base64(null)) == 0`, `not any(strings.scan_base64(null),true)`, `not any(strings.scan_base64('!!!'),true)`} {
		if got := compile(t, source).Evaluate(context.Background(), mql.Evidence{}).Outcome(); got.Kind() != "match" {
			t.Fatalf("%s: %#v", source, got)
		}
	}
}

func TestBase64OutputLimitAndUnavailableInput(t *testing.T) {
	p := compile(t, `length(strings.scan_base64(sender.display_name)) == 512`)
	for _, tc := range []struct {
		count int
		want  string
	}{{512, "match"}, {513, "evaluation_error"}} {
		got := p.Evaluate(context.Background(), evidence(t, map[string]any{"sender.display_name": present(strings.Repeat("YWJjZA==!", tc.count), "from")})).Outcome()
		if got.Kind() != tc.want {
			t.Fatalf("count %d: %#v", tc.count, got)
		}
	}
	got := p.Evaluate(context.Background(), mql.Evidence{}).Outcome()
	if got.Kind() != "incomplete" {
		t.Fatalf("missing scanner input: %#v", got)
	}
	p = compile(t, `any(strings.scan_base64('YWJjZA=='),null)`)
	if got := p.Evaluate(context.Background(), mql.Evidence{}).Outcome(); got.Kind() != "no_match" {
		t.Fatalf("null scan predicate: %#v", got)
	}
}
