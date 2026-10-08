package evaluator

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"cel.dev/cel-go/cel"
	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
	"cel.dev/cel-go/common/types/traits"
	"cel.dev/cel-go/interpreter"
)

// Outcome is one of five engine results, and match is never phishing verdict.
// Separate types for results and failures follow Protovalidate's validator design.
// https://github.com/bufbuild/protovalidate-go/blob/8a2ad0560bc96cec15ab69092616b0e2c85733d7/validator.go#L45-L52
type Outcome interface {
	// Kind names the result in JSON: match, no_match, null, incomplete or evaluation_error.
	Kind() string
	outcome()
}

// Matched means rule condition is true, and witnesses name links behind match.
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

// NoMatch means rule condition is false, which does not make email safe.
type NoMatch struct{}

// Kind returns "no_match".
func (NoMatch) Kind() string { return "no_match" }
func (NoMatch) outcome()     {}

// Null means evaluation finished with MQL null, such as comparison with missing value.
type Null struct{}

// Kind returns "null".
func (Null) Kind() string { return "null" }
func (Null) outcome()     {}

// Incomplete means rule needs field caller did not supply, so rule did not run.
type Incomplete struct {
	Missing []MissingField `json:"missing"`
}

// Kind returns "incomplete".
func (Incomplete) Kind() string { return "incomplete" }
func (Incomplete) outcome()     {}

// EvaluationError means evaluation stopped, such as on cost limit or deadline.
type EvaluationError struct {
	Reason Failure `json:"reason"`
}

// Failure says why evaluation or explanation stopped, from a closed set of reasons.
type Failure string

// Input limits are rule-driven, such as pattern from evidence exceeding 1024 bytes.
// Internal means engine bug, since generated programs guard every other runtime error.
const (
	FailureCostLimit        Failure = "cost_limit"
	FailureMessageCostLimit Failure = "message_cost_limit"
	FailureInputLimit       Failure = "input_limit"
	FailureDeadline         Failure = "deadline"
	FailureCancelled        Failure = "cancelled"
	FailureInternal         Failure = "internal"
)

// Kind returns "evaluation_error".
func (EvaluationError) Kind() string { return "evaluation_error" }
func (EvaluationError) outcome()     {}

// EvidenceReference names field rule read and evidence IDs behind its value.
type EvidenceReference struct {
	Field       string   `json:"field"`
	EvidenceIDs []string `json:"evidence_ids"`
}

// MissingField names field rule needed and why caller could not supply it.
type MissingField struct {
	Field  string `json:"field"`
	Reason string `json:"reason"`
}

// Witness lists links that satisfied one any() over body.links, at its place in rule.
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

// Outcome returns evaluation outcome, or nil for uninitialized result.
func (r Result) Outcome() Outcome { return r.outcome }

// MarshalJSON writes outcome with its kind, so readers can tell five results apart.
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

// Evaluate needs every field rule reads, including each link's fields, before starting.
// Missing field makes result incomplete, even in branch that would never run, stricter than MQL null.
// It spends from caller's message allowance and returns what remains, or -1 once allowance is closed.
// Closed allowance fails rule before evidence is checked, so later rules report message_cost_limit.
func (p *Program) Evaluate(ctx context.Context, message Evidence, remainingBudget int64) (Result, int64) {
	result := Result{RuleID: p.rule.ID, Revision: p.rule.Revision}

	if remainingBudget < 0 {
		remainingBudget = -1
	}
	finish := func(outcome Outcome) (Result, int64) {
		result.outcome = outcome
		return result, remainingBudget
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	if ctx.Err() != nil {
		return finish(EvaluationError{failureOf(ctx, ctx.Err())})
	}

	if remainingBudget <= 0 {
		return finish(EvaluationError{FailureMessageCostLimit})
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

		if remainingBudget <= 0 {
			return nil, errMessageBudgetExceeded
		}

		if *spent >= evaluationCostLimit {
			return nil, errBudgetExceeded
		}
		value, details, err := program.ContextEval(ctx, activation)
		// Failed work is charged too, before result or error is used, as in Kubernetes admission.
		// Unknown cost closes allowance, since unknown work cannot be free.
		// https://github.com/kubernetes/kubernetes/blob/f78e722310e50bcaca9276be22276d9e91d91308/staging/src/k8s.io/apiserver/pkg/admission/plugin/cel/activation.go#L179-L211
		if details == nil || details.ActualCost() == nil {
			remainingBudget = -1
			return nil, errCostUnavailable
		}

		cost := *details.ActualCost()
		if cost > math.MaxInt64 || int64(cost) > remainingBudget {
			remainingBudget = -1
			return nil, errMessageBudgetExceeded
		}

		remainingBudget -= int64(cost)
		if cost > evaluationCostLimit-*spent {
			return nil, errBudgetExceeded
		}
		*spent += cost

		if err != nil {
			return nil, err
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
	failWitness := func(reason Failure) (Result, int64) {
		matched.Witnesses, matched.WitnessesComplete, matched.WitnessFailure = []Witness{}, false, reason
		return finish(matched)
	}

	for _, witness := range p.witnesses {
		values, err := eval(witness.program, &explanationCost)
		if err != nil {
			return failWitness(failureOf(ctx, err))
		}

		list, ok := values.(traits.Lister)
		if !ok {
			return failWitness(FailureInternal)
		}
		ids := []string{}

		index := 0
		for it := list.Iterator(); it.HasNext() == types.True; index++ {
			value := it.Next()

			if index >= len(links) {
				return failWitness(FailureInternal)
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
	errBudgetExceeded        = errors.New("evaluation cost limit exceeded")
	errMessageBudgetExceeded = errors.New("message evaluation cost limit exceeded")
	errCostUnavailable       = errors.New("evaluation cost unavailable")
	errInputLimit            = errors.New("evaluation input limit exceeded")
)

// failureOf classifies by error type, never message text, for decision and explanation alike.
func failureOf(ctx context.Context, err error) Failure {
	var cancelled interpreter.EvalCancelledError
	switch {
	case errors.Is(err, errMessageBudgetExceeded):
		return FailureMessageCostLimit
	case errors.Is(err, errCostUnavailable):
		return FailureInternal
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
