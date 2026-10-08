package evaluator_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/romanornr/angry-carp/mql/evaluator"
)

func TestBase64ReferenceResults(t *testing.T) {
	data, err := os.ReadFile("../testdata/wordpress/base64-reference.json")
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
			result, _ := compile(t, source).Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)

			got := result.Outcome()
			if got.Kind() != "match" {
				t.Fatalf("reference mismatch: %#v; %s", got, source)
			}
		})
	}

	for _, source := range []string{`length(strings.scan_base64(null)) == 0`, `not any(strings.scan_base64(null),true)`, `not any(strings.scan_base64('!!!'),true)`} {
		result, _ := compile(t, source).Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)
		if got := result.Outcome(); got.Kind() != "match" {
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
		result, _ := p.Evaluate(context.Background(), evidence(t, map[string]any{"sender.display_name": present(strings.Repeat("YWJjZA==!", tc.count), "from")}), evaluator.MessageCostLimit)

		got := result.Outcome()
		if got.Kind() != tc.want {
			t.Fatalf("count %d: %#v", tc.count, got)
		}
	}
	result, _ := p.Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)

	got := result.Outcome()
	if got.Kind() != "incomplete" {
		t.Fatalf("missing scanner input: %#v", got)
	}

	scanner, _ := p.Evaluate(context.Background(), evidence(t, map[string]any{"sender.display_name": present(strings.Repeat("b", 16*1024+1), "from")}), evaluator.MessageCostLimit)
	if scanner.Outcome() != (evaluator.EvaluationError{Reason: evaluator.FailureInputLimit}) {
		t.Fatalf("scanner input limit: %#v", scanner.Outcome())
	}
	p = compile(t, `any(strings.scan_base64('YWJjZA=='),null)`)

	result, _ = p.Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)
	if got := result.Outcome(); got.Kind() != "no_match" {
		t.Fatalf("null scan predicate: %#v", got)
	}
}
