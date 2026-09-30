package mql

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"cel.dev/cel-go/cel"
	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
	"cel.dev/cel-go/common/types/traits"
	"cel.dev/cel-go/interpreter"
)

// Outcome is one of five engine results, and a match is never a phishing verdict.
// Separate types for results and failures follow Protovalidate's validator design.
// https://github.com/bufbuild/protovalidate-go/blob/8a2ad0560bc96cec15ab69092616b0e2c85733d7/validator.go#L45-L52
type Outcome interface {
	// Kind names the result in JSON: match, no_match, null, incomplete or evaluation_error.
	Kind() string
	outcome()
}

// Matched means rule condition is true. Witnesses name links behind match.
// If explanation fails, match stands with no witnesses and failure reason.
// Missing witnesses then mean "not explained", never "no links involved".
type Matched struct {
	Inputs            []EvidenceReference `json:"inputs"`
	Witnesses         []Witness           `json:"witnesses"`
	WitnessesComplete bool                `json:"witnesses_complete"`
	WitnessFailure    Failure             `json:"witness_failure,omitempty"`
}

// Kind returns "match".
func (Matched) Kind() string { return "match" }
func (Matched) outcome()     {}

// NoMatch means the rule condition is false, which does not make the email safe.
type NoMatch struct{}

// Kind returns "no_match".
func (NoMatch) Kind() string { return "no_match" }
func (NoMatch) outcome()     {}

// Null means evaluation finished with MQL null, such as a comparison with a missing value.
type Null struct{}

// Kind returns "null".
func (Null) Kind() string { return "null" }
func (Null) outcome()     {}

// Incomplete means a field the rule needs was not supplied, so the rule did not run.
type Incomplete struct {
	Missing []MissingField `json:"missing"`
}

// Kind returns "incomplete".
func (Incomplete) Kind() string { return "incomplete" }
func (Incomplete) outcome()     {}

// EvaluationError means evaluation stopped, such as on the cost limit or the deadline.
type EvaluationError struct {
	Reason Failure `json:"reason"`
}

// Failure says why evaluation or explanation stopped, from a closed set of reasons.
type Failure string

// Input limits are rule-driven, such as a pattern read from evidence that exceeds 1024 bytes.
// Internal means an engine bug, since generated programs guard every other runtime error.
const (
	FailureCostLimit  Failure = "cost_limit"
	FailureInputLimit Failure = "input_limit"
	FailureDeadline   Failure = "deadline"
	FailureCancelled  Failure = "cancelled"
	FailureInternal   Failure = "internal"
)

// Kind returns "evaluation_error".
func (EvaluationError) Kind() string { return "evaluation_error" }
func (EvaluationError) outcome()     {}

// EvidenceReference names a field the rule read and the evidence IDs behind its value.
type EvidenceReference struct {
	Field       string   `json:"field"`
	EvidenceIDs []string `json:"evidence_ids"`
}

// MissingField names a field the rule needed and why the caller could not supply it.
type MissingField struct {
	Field  string `json:"field"`
	Reason string `json:"reason"`
}

// Witness lists the links that satisfied one any() over body.links, at its place in the rule.
type Witness struct {
	SourceOffset int      `json:"source_offset"`
	EvidenceIDs  []string `json:"evidence_ids"`
}

// Result is one rule outcome, tagged with the rule ID and its source revision.
type Result struct {
	RuleID   string
	Revision string
	outcome  Outcome
}

// Outcome returns the evaluation outcome, or nil for an uninitialized result.
func (r Result) Outcome() Outcome { return r.outcome }

// MarshalJSON writes the outcome with its kind, so readers can tell the five results apart.
func (r Result) MarshalJSON() ([]byte, error) {
	if r.outcome == nil {
		return nil, fmt.Errorf("result requires an outcome")
	}
	return json.Marshal(struct {
		RuleID   string  `json:"rule_id"`
		Revision string  `json:"revision"`
		Kind     string  `json:"kind"`
		Details  Outcome `json:"details"`
	}{r.RuleID, r.Revision, r.outcome.Kind(), r.outcome})
}

// Evaluate needs every field the rule reads, including each link's fields, before it starts.
// A missing field makes the result incomplete, even in a branch that would never run.
// This check is stricter than MQL null, which covers values the caller did supply.
func (p *Program) Evaluate(ctx context.Context, message Evidence) Result {
	result := Result{RuleID: p.rule.ID, Revision: p.rule.Revision}
	finish := func(outcome Outcome) Result { result.outcome = outcome; return result }
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if ctx.Err() != nil {
		return finish(EvaluationError{failureOf(ctx, ctx.Err())})
	}
	activation, inputs, links, missing := p.prepare(message)
	if len(missing) != 0 {
		return finish(Incomplete{missing})
	}
	// Decision and explanation get separate budgets, so explaining a match can never unmake it.
	eval := func(program cel.Program, spent *uint64) (ref.Val, error) {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		value, details, err := program.ContextEval(ctx, activation)
		if err != nil {
			return nil, err
		}
		if details != nil && details.ActualCost() != nil {
			if *details.ActualCost() > evaluationCostLimit-*spent {
				return nil, errBudgetExceeded
			}
			*spent += *details.ActualCost()
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return value, nil
	}
	var decisionCost, explanationCost uint64
	value, err := eval(p.program, &decisionCost)
	if err != nil {
		return finish(EvaluationError{failureOf(ctx, err)})
	}
	switch value {
	case types.Int(0):
		return finish(NoMatch{})
	case types.Int(2):
		return finish(Null{})
	case types.Int(1):
	default:
		return finish(EvaluationError{FailureInternal})
	}
	matched := Matched{Inputs: inputs, Witnesses: []Witness{}, WitnessesComplete: true}
	for _, witness := range p.witnesses {
		values, err := eval(witness.program, &explanationCost)
		if err != nil {
			matched.Witnesses, matched.WitnessesComplete, matched.WitnessFailure = []Witness{}, false, failureOf(ctx, err)
			return finish(matched)
		}
		list, ok := values.(traits.Lister)
		if !ok {
			return finish(EvaluationError{FailureInternal})
		}
		ids := []string{}
		index := 0
		for it := list.Iterator(); it.HasNext() == types.True; index++ {
			value := it.Next()
			if index >= len(links) {
				return finish(EvaluationError{FailureInternal})
			}
			if value == types.Int(1) {
				ids = append(ids, links[index].id)
			}
		}
		if len(ids) > 0 {
			matched.Witnesses = append(matched.Witnesses, Witness{witness.offset, ids})
		}
	}
	return finish(matched)
}

func (p *Program) prepare(message Evidence) (map[string]any, []EvidenceReference, linksDatum, []MissingField) {
	fields := make(map[string]string)
	truths := make(map[string]int64)
	for path, kind := range rootFields {
		if kind == booleanValue {
			truths[path] = 2
		}
	}
	links := linksDatum{}
	linksPresent := false
	inputs := []EvidenceReference{}
	missing := []MissingField{}
	if cell, ok := message.fields["body.links"].(present); ok {
		if value, ok := cell.value.(linksDatum); ok {
			links = value
			linksPresent = true
		}
	}
	check := func(path string, cell inputField) {
		switch value := cell.(type) {
		case nil:
			missing = append(missing, MissingField{path, "not_supplied"})
		case unavailable:
			missing = append(missing, MissingField{path, value.reason})
		case present:
			inputs = append(inputs, EvidenceReference{path, append([]string{}, value.evidence...)})
		case absent:
			inputs = append(inputs, EvidenceReference{path, append([]string{}, value.evidence...)})
		}
	}
	for _, path := range p.needed.Fields {
		if strings.HasPrefix(path, "body.links[].") {
			key := strings.TrimPrefix(path, "body.links[].")
			for _, link := range links {
				check(path+"@"+link.id, link.fields[key])
			}
			continue
		}
		cell := message.fields[path]
		check(path, cell)
		if value, ok := cell.(present); ok {
			switch v := value.value.(type) {
			case textDatum:
				fields[path] = string(v)
			case boolDatum:
				truths[path] = 0
				if v {
					truths[path] = 1
				}
			}
		}
	}
	queries := make(map[string]map[string][]string)
	linkValues := make([]map[string]string, 0, len(links))
	for _, link := range links {
		values := map[string]string{"@id": link.id}
		queries[link.id] = map[string][]string{}
		for key, cell := range link.fields {
			if value, ok := cell.(present); ok {
				switch v := value.value.(type) {
				case textDatum:
					values[key] = string(v)
				case queryDatum:
					values["@query"] = "present"
					queries[link.id] = map[string][]string(v)
				}
			}
		}
		linkValues = append(linkValues, values)
	}
	return map[string]any{"fields": fields, "truths": truths, "queries": queries, "links": linkValues, "links_present": linksPresent}, inputs, links, missing
}

// CEL functions return these wrapped in types.WrapErr, so failureOf can tell them apart.
var (
	errBudgetExceeded = errors.New("evaluation cost limit exceeded")
	errInputLimit     = errors.New("evaluation input limit exceeded")
)

// Classifies by error type, never by message text, for decision and explanation alike.
func failureOf(ctx context.Context, err error) Failure {
	var cancelled interpreter.EvalCancelledError
	switch {
	case errors.Is(err, errBudgetExceeded), errors.As(err, &cancelled) && cancelled.Cause == interpreter.CostLimitExceeded:
		return FailureCostLimit
	case errors.Is(err, errInputLimit):
		return FailureInputLimit
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return FailureDeadline
	case ctx.Err() != nil:
		return FailureCancelled
	}
	return FailureInternal
}
