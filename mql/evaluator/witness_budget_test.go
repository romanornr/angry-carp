package evaluator_test

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/romanornr/angry-carp/mql/evaluator"
)

// budgetEvidence supplies links whose searches cost about 3.2 million units each.
// Twenty links fit the 100 million phase allowance and forty do not.
// Only the link at match holds the needle.
func budgetEvidence(t *testing.T, count, match int) evaluator.Evidence {
	t.Helper()
	needle := strings.Repeat("n", 196)
	links := []any{}

	for i := range count {
		path := strings.Repeat("b", 16000)
		if i == match {
			path += needle
		}
		links = append(links, link(fmt.Sprintf("l%d", i), "example.org", "/", "https://example.org/"+path))
	}

	return evidence(t, map[string]any{"sender.display_name": present(needle, "from"), "body.links": present(links, "body")})
}

func TestWitnessPassDoesNotSpendTheDecisionBudget(t *testing.T) {
	p := compile(t, `any(body.links, strings.icontains(.href_url.url, sender.display_name))`)
	checkLink(t, p, budgetEvidence(t, 20, 19), "match", "l19")
}

func TestExplanationFailureKeepsMatchAndClearsWitnesses(t *testing.T) {
	const needle = `any(body.links, strings.icontains(.href_url.url, sender.display_name))`
	oversized := evidence(t, map[string]any{
		"sender.display_name": present(strings.Repeat("a", 1025), "from"),
		"body.links":          present([]any{link("l0", "example.org", "/", "https://example.org/")}, "body"),
	})
	costly := evidence(t, map[string]any{
		"body.links": present([]any{link("l0", "example.org", "/", strings.Repeat("b", 80*1024))}, "body"),
	})

	for _, tc := range []struct {
		name, source string
		message      evaluator.Evidence
		want         evaluator.Failure
	}{
		{"explanation exceeds budget", needle, budgetEvidence(t, 40, 0), evaluator.FailureCostLimit},
		{"decision skips oversized pattern", "true or " + needle, oversized, evaluator.FailureInputLimit},
		{"quantifiers share explanation budget", needle + " and " + needle, budgetEvidence(t, 20, 0), evaluator.FailureCostLimit},
		{"single call refused", `true or any(body.links, regex.icontains(.href_url.url, 'x[a-z]{0,700}y'))`, costly, evaluator.FailureCostLimit},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result, _ := compile(t, tc.source).Evaluate(context.Background(), tc.message, evaluator.MessageCostLimit)

			match, ok := result.Outcome().(evaluator.Matched)
			if !ok || match.WitnessesComplete || len(match.Witnesses) != 0 || match.WitnessFailure != tc.want {
				t.Fatalf("got %#v, want match without witnesses and failure %s", result.Outcome(), tc.want)
			}
		})
	}
}

func TestMessageExplanationOverrunClearsWitnesses(t *testing.T) {
	p := compile(t, `any(body.links, true) and any(body.links, true)`)
	message := evidence(t, map[string]any{"body.links": present([]any{link("l0", "example.org", "/", "https://example.org/")}, "body")})
	result, remaining := p.Evaluate(context.Background(), message, evaluator.MessageCostLimit)

	cost := evaluator.MessageCostLimit - remaining
	if matched, ok := result.Outcome().(evaluator.Matched); !ok || !matched.WitnessesComplete || len(matched.Witnesses) != 2 || cost <= 0 {
		t.Fatalf("calibration: %#v, cost %d", result.Outcome(), cost)
	}
	result, remaining = p.Evaluate(context.Background(), message, cost-1)

	matched, ok := result.Outcome().(evaluator.Matched)
	if !ok || matched.WitnessesComplete || len(matched.Witnesses) != 0 || matched.WitnessFailure != evaluator.FailureMessageCostLimit || remaining != -1 {
		t.Fatalf("explanation overrun: %#v, %d", result.Outcome(), remaining)
	}
}
