package mql_test

import (
	"context"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/romanornr/angry-carp/mql"
)

// First link matches, so the decision pays for one link and the witness pass pays for all of them.
func budgetEvidence(t *testing.T, others, otherLength int) mql.Evidence {
	t.Helper()
	needle := "needle-0123456789"
	links := []any{link("first", "example.org", "/", "https://example.org/"+strings.Repeat("a", 3800)+needle)}
	for i := range others {
		links = append(links, link(fmt.Sprintf("other%d", i), "example.org", "/", "https://example.org/"+strings.Repeat("b", otherLength)))
	}
	return evidence(t, map[string]any{"sender.display_name": present(needle, "from"), "body.links": present(links, "body")})
}

func TestWitnessPassDoesNotSpendTheDecisionBudget(t *testing.T) {
	p := compile(t, `any(body.links, strings.icontains(.href_url.url, sender.display_name))`)
	got := p.Evaluate(context.Background(), budgetEvidence(t, 2, 1500)).Outcome()
	match, ok := got.(mql.Matched)
	if !ok {
		t.Fatalf("decision plus explanation exceeded one shared budget: %#v", got)
	}
	if !match.WitnessesComplete || !reflect.DeepEqual(match.Witnesses, []mql.Witness{{SourceOffset: 0, EvidenceIDs: []string{"first"}}}) {
		t.Fatalf("witnesses: %#v", match)
	}
}

func TestWitnessBudgetExhaustionKeepsTheMatch(t *testing.T) {
	p := compile(t, `any(body.links, strings.icontains(.href_url.url, sender.display_name))`)
	got := p.Evaluate(context.Background(), budgetEvidence(t, 10, 2000)).Outcome()
	match, ok := got.(mql.Matched)
	if !ok {
		t.Fatalf("explanation budget turned a match into %#v", got)
	}
	if match.WitnessesComplete || len(match.Witnesses) != 0 || match.WitnessFailure != "cost_limit" {
		t.Fatalf("incomplete witnesses must be reported as such: %#v", match)
	}
}

// Decision short-circuits on true, so only explanation meets the oversized pattern.
func TestWitnessErrorAfterShortCircuitKeepsTheMatch(t *testing.T) {
	p := compile(t, `true or any(body.links, strings.icontains(.href_url.url, sender.display_name))`)
	got := p.Evaluate(context.Background(), evidence(t, map[string]any{
		"sender.display_name": present(strings.Repeat("a", 1025), "from"),
		"body.links":          present([]any{link("l0", "example.org", "/", "https://example.org/")}, "body"),
	})).Outcome()
	match, ok := got.(mql.Matched)
	if !ok || match.WitnessesComplete || len(match.Witnesses) != 0 || match.WitnessFailure != "evaluation_error" {
		t.Fatalf("explanation error must not undo the decided match: %#v", got)
	}
}

// Each quantifier's explanation fits alone, but together they exceed the explanation budget.
func TestExplanationBudgetSpansQuantifiersAndClearsPartialWitnesses(t *testing.T) {
	p := compile(t, `any(body.links, strings.icontains(.href_url.url, sender.display_name)) and any(body.links, strings.icontains(.href_url.url, sender.display_name))`)
	got := p.Evaluate(context.Background(), budgetEvidence(t, 1, 1500)).Outcome()
	match, ok := got.(mql.Matched)
	if !ok || match.WitnessesComplete || len(match.Witnesses) != 0 || match.WitnessFailure != "cost_limit" {
		t.Fatalf("combined explanation cost must stop the pass and drop partial witnesses: %#v", got)
	}
}
