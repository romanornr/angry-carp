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
			checkKind(t, compile(t, source), evaluator.Evidence{}, "match")
		})
	}

	for _, source := range []string{`length(strings.scan_base64(null)) == 0`, `not any(strings.scan_base64(null),true)`, `not any(strings.scan_base64('!!!'),true)`} {
		checkKind(t, compile(t, source), evaluator.Evidence{}, "match")
	}
}

func TestBase64OutputLimitAndUnavailableInput(t *testing.T) {
	p := compile(t, `length(strings.scan_base64(sender.display_name)) == 512`)
	for _, tc := range []struct {
		count int
		want  string
	}{{512, "match"}, {513, "evaluation_error"}} {
		message := evidence(t, map[string]any{"sender.display_name": present(strings.Repeat("YWJjZA==!", tc.count), "from")})
		checkKind(t, p, message, tc.want)
	}
	checkKind(t, p, evaluator.Evidence{}, "incomplete")

	scanner, _ := p.Evaluate(context.Background(), evidence(t, map[string]any{"sender.display_name": present(strings.Repeat("b", 16*1024+1), "from")}), evaluator.MessageCostLimit)
	if scanner.Outcome() != (evaluator.EvaluationError{Reason: evaluator.FailureInputLimit}) {
		t.Fatalf("scanner input limit: %#v", scanner.Outcome())
	}
	p = compile(t, `any(strings.scan_base64('YWJjZA=='),null)`)

	checkKind(t, p, evaluator.Evidence{}, "no_match")
}
