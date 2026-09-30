package mql_test

import (
	"context"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/romanornr/angry-carp/mql"
)

// Searching one link costs about 336 thousand units of the 10 million budget.
// So 20 links fit and 40 do not. Only the link at match holds the needle.
func budgetEvidence(t *testing.T, count, match int) mql.Evidence {
	t.Helper()
	needle := "needle-0123456789"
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
	got := p.Evaluate(context.Background(), budgetEvidence(t, 20, 19)).Outcome()
	match, ok := got.(mql.Matched)
	if !ok {
		t.Fatalf("decision plus explanation exceeded one shared budget: %#v", got)
	}
	if !match.WitnessesComplete || !reflect.DeepEqual(match.Witnesses, []mql.Witness{{SourceOffset: 0, EvidenceIDs: []string{"l19"}}}) {
		t.Fatalf("witnesses: %#v", match)
	}
}

func TestWitnessBudgetExhaustionKeepsTheMatch(t *testing.T) {
	p := compile(t, `any(body.links, strings.icontains(.href_url.url, sender.display_name))`)
	got := p.Evaluate(context.Background(), budgetEvidence(t, 40, 0)).Outcome()
	match, ok := got.(mql.Matched)
	if !ok {
		t.Fatalf("explanation budget turned a match into %#v", got)
	}
	if match.WitnessesComplete || len(match.Witnesses) != 0 || match.WitnessFailure != mql.FailureCostLimit {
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
	if !ok || match.WitnessesComplete || len(match.Witnesses) != 0 || match.WitnessFailure != mql.FailureInputLimit {
		t.Fatalf("explanation error must not undo the decided match: %#v", got)
	}
}

// Each quantifier's explanation fits alone, but together they exceed the explanation budget.
func TestExplanationBudgetSpansQuantifiersAndClearsPartialWitnesses(t *testing.T) {
	p := compile(t, `any(body.links, strings.icontains(.href_url.url, sender.display_name)) and any(body.links, strings.icontains(.href_url.url, sender.display_name))`)
	got := p.Evaluate(context.Background(), budgetEvidence(t, 20, 0)).Outcome()
	match, ok := got.(mql.Matched)
	if !ok || match.WitnessesComplete || len(match.Witnesses) != 0 || match.WitnessFailure != mql.FailureCostLimit {
		t.Fatalf("combined explanation cost must stop the pass and drop partial witnesses: %#v", got)
	}
}

// A pattern too costly for one call is refused before it runs, and that refusal is a cost limit.
func TestRefusedPatternReportsTheCostLimit(t *testing.T) {
	p := compile(t, `true or any(body.links, regex.icontains(.href_url.url, 'x[a-z]{0,700}y'))`)
	got := p.Evaluate(context.Background(), budgetEvidence(t, 1, -1)).Outcome()
	match, ok := got.(mql.Matched)
	if !ok || match.WitnessesComplete || match.WitnessFailure != mql.FailureCostLimit {
		t.Fatalf("refused pattern must report the cost limit: %#v", got)
	}
}
