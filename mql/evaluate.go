package mql

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"cel.dev/cel-go/cel"
	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
	"cel.dev/cel-go/common/types/traits"
)

// Outcome is a closed set of engine results. A match is not a phishing verdict.
// The structured result design follows Protovalidate's IDs and separate failures:
// https://github.com/bufbuild/protovalidate-go/blob/8a2ad0560bc96cec15ab69092616b0e2c85733d7/validator.go#L45-L52
type Outcome interface {
	Kind() string
	outcome()
}
type Matched struct {
	Inputs    []EvidenceReference `json:"inputs"`
	Witnesses []Witness           `json:"witnesses"`
}

func (Matched) Kind() string { return "match" }
func (Matched) outcome()     {}

type NoMatch struct{}

func (NoMatch) Kind() string { return "no_match" }
func (NoMatch) outcome()     {}

type Null struct{}

func (Null) Kind() string { return "null" }
func (Null) outcome()     {}

type Incomplete struct {
	Missing []MissingField `json:"missing"`
}

func (Incomplete) Kind() string { return "incomplete" }
func (Incomplete) outcome()     {}

type EvaluationError struct {
	Reason string `json:"reason"`
}

func (EvaluationError) Kind() string { return "evaluation_error" }
func (EvaluationError) outcome()     {}

type EvidenceReference struct {
	Field       string   `json:"field"`
	EvidenceIDs []string `json:"evidence_ids"`
}
type MissingField struct {
	Field  string `json:"field"`
	Reason string `json:"reason"`
}
type Witness struct {
	SourceOffset int      `json:"source_offset"`
	EvidenceIDs  []string `json:"evidence_ids"`
}

type Result struct {
	RuleID   string
	Revision string
	outcome  Outcome
}

// Outcome returns the evaluation outcome, or nil for an uninitialized result.
func (r Result) Outcome() Outcome { return r.outcome }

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

// Evaluate requires complete extraction for every referenced field, including
// every link's referenced fields. This conservative precondition applies before
// boolean short-circuiting and is separate from MQL's null semantics.
func (p *Program) Evaluate(ctx context.Context, message Evidence) Result {
	result := Result{RuleID: p.rule.ID, Revision: p.rule.Revision}
	finish := func(outcome Outcome) Result { result.outcome = outcome; return result }
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if ctx.Err() != nil {
		return finish(EvaluationError{ctx.Err().Error()})
	}
	activation, inputs, links, missing := p.prepare(message)
	if len(missing) != 0 {
		return finish(Incomplete{missing})
	}
	var spent uint64
	eval := func(program cel.Program) (ref.Val, error) {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		value, details, err := program.ContextEval(ctx, activation)
		if err != nil {
			return nil, err
		}
		if details != nil && details.ActualCost() != nil {
			spent += *details.ActualCost()
		}
		if spent > evaluationCostLimit {
			return nil, fmt.Errorf("combined evaluation and explanation cost limit exceeded")
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return value, nil
	}
	value, err := eval(p.program)
	if err != nil {
		return finish(EvaluationError{err.Error()})
	}
	switch value {
	case types.Int(0):
		return finish(NoMatch{})
	case types.Int(2):
		return finish(Null{})
	case types.Int(1):
	default:
		return finish(EvaluationError{"invalid generated truth value"})
	}
	matched := Matched{Inputs: inputs, Witnesses: []Witness{}}
	for _, witness := range p.witnesses {
		values, err := eval(witness.program)
		if err != nil {
			return finish(EvaluationError{err.Error()})
		}
		list, ok := values.(traits.Lister)
		if !ok {
			return finish(EvaluationError{"invalid witness result"})
		}
		ids := []string{}
		index := 0
		for it := list.Iterator(); it.HasNext() == types.True; index++ {
			value := it.Next()
			if index >= len(links) {
				return finish(EvaluationError{"invalid witness index"})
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
