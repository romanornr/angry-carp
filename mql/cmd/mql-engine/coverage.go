package main

import (
	"fmt"
	"slices"
	"strings"

	"github.com/romanornr/angry-carp/mql"
)

// coverageReport says per rule whether it imports, what first stopped parser, and what it references.
// Gaps and completions are lexical predictions for planning, and re-importing after changes proves them.
type coverageReport struct {
	Version  string          `json:"engine_version"`
	Revision string          `json:"revision"`
	Summary  coverageSummary `json:"summary"`
	Rules    []coveredRule   `json:"rules"`
}

type coveredRule struct {
	Path       string          `json:"path"`
	Status     string          `json:"status"`
	Diagnostic *mql.Diagnostic `json:"diagnostic,omitempty"`
	Blocker    string          `json:"first_blocker,omitempty"`
	ScanError  string          `json:"scan_error,omitempty"`
	Needs      *needs          `json:"needs,omitempty"`
	Gaps       []gap           `json:"gaps,omitempty"`
}

// coverageSummary counts rules, and completions count rules without capability gaps.
// Completion key is rule's only predicted gap, or its only two gaps as pair.
type coverageSummary struct {
	Rules                  int            `json:"rules"`
	Statuses               map[string]int `json:"statuses"`
	FirstBlockers          map[string]int `json:"first_blockers"`
	ScanUnavailable        int            `json:"scan_unavailable"`
	NoCapabilitiesDetected int            `json:"no_capabilities_detected"`
	Capabilities           map[string]int `json:"capabilities"`
	Constructs             map[string]int `json:"constructs"`
	CompletedBy            map[string]int `json:"completed_by"`
	CompletedByPair        map[string]int `json:"completed_by_pair"`
	PredictionMisses       predictionMiss `json:"prediction_misses"`
}

// predictionMiss counts should stay near zero, or else gap model misses something compiler knows.
type predictionMiss struct {
	SupportedWithGaps   int `json:"supported_with_gaps"`
	RejectedWithoutGaps int `json:"rejected_without_gaps"`
}

func coverageFor(path string, data []byte, diagnostic *mql.Diagnostic) coveredRule {
	rule := coveredRule{Path: path, Status: "supported"}
	if diagnostic != nil {
		rule.Status, rule.Diagnostic, rule.Blocker = diagnostic.Code, diagnostic, blockerGroup(diagnostic)
	}

	needs, err := scanYAMLNeeds(data)
	if err != nil {
		rule.ScanError = err.Error()
	} else {
		rule.Needs, rule.Gaps = &needs, gaps(needs)
	}

	return rule
}

func summarizeCoverage(rules []coveredRule) coverageSummary {
	summary := coverageSummary{Rules: len(rules), Statuses: map[string]int{}, FirstBlockers: map[string]int{}, Capabilities: map[string]int{},
		Constructs: map[string]int{}, CompletedBy: map[string]int{}, CompletedByPair: map[string]int{}}
	for _, rule := range rules {
		summary.Statuses[rule.Status]++
		if rule.Blocker != "" {
			summary.FirstBlockers[rule.Blocker]++
		}

		if rule.Needs == nil {
			summary.ScanUnavailable++
			continue
		}

		for _, capability := range rule.Needs.Capabilities {
			summary.Capabilities[capability]++
		}

		for _, construct := range rule.Needs.Constructs {
			summary.Constructs[construct]++
		}

		if len(rule.Needs.Capabilities) == 0 {
			summary.NoCapabilitiesDetected++
		}

		supported := rule.Status == "supported"
		switch {
		case supported && len(rule.Gaps) > 0:
			summary.PredictionMisses.SupportedWithGaps++
		case !supported && len(rule.Gaps) == 0:
			summary.PredictionMisses.RejectedWithoutGaps++
		case !supported && !slices.ContainsFunc(rule.Gaps, func(gap gap) bool { return gap.Kind == gapCapability }):
			switch len(rule.Gaps) {
			case 1:
				summary.CompletedBy[rule.Gaps[0].String()]++
			case 2:
				summary.CompletedByPair[rule.Gaps[0].String()+" + "+rule.Gaps[1].String()]++
			}
		}
	}

	return summary
}

// blockerGroup labels parser's first error for display, since later errors stay hidden behind it.
// It reads ANTLR's English messages, so these labels are for people, not stable codes.
func blockerGroup(d *mql.Diagnostic) string {
	switch d.Code {
	case "unsupported_rule":
		return d.Message
	case "unsupported_syntax":
	default:
		return d.Code
	}

	if text, ok := strings.CutPrefix(d.Message, "token recognition error at: '"); ok {
		return fmt.Sprintf("unreadable %.2s", strings.TrimSpace(strings.TrimSuffix(text, "'")))
	}

	for _, prefix := range []string{"mismatched input '", "extraneous input '"} {
		if text, ok := strings.CutPrefix(d.Message, prefix); ok {
			if strings.HasPrefix(text, ".") {
				return "member access after a call or index"
			}
			token, _, _ := strings.Cut(text, "'")

			return "unexpected " + token
		}
	}

	return "unreadable expression"
}
