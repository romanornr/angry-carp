package evaluator

import (
	"context"
	"testing"

	"cel.dev/cel-go/cel"
	"github.com/romanornr/angry-carp/mql"
)

func TestWrongWitnessShapePreservesMatch(t *testing.T) {
	for _, expression := range []string{"1", "[1]"} {
		condition, diagnostic := mql.ParseCondition("true")
		if diagnostic != nil {
			t.Fatal(diagnostic)
		}

		p, diagnostic := Compile(mql.Rule{ID: "test", Name: "test", Source: "true", Revision: "local", Path: "test.yml", Condition: condition})
		if diagnostic != nil {
			t.Fatal(diagnostic)
		}

		env, err := cel.NewEnv()
		if err != nil {
			t.Fatal(err)
		}

		ast, issues := env.Compile(expression)
		if issues.Err() != nil {
			t.Fatal(issues.Err())
		}

		witness, err := env.Program(ast, cel.CostTracking(nil))
		if err != nil {
			t.Fatal(err)
		}
		p.witnesses = []witnessProgram{{program: witness}}
		result, remaining := p.Evaluate(context.Background(), Evidence{}, MessageCostLimit)

		matched, ok := result.Outcome().(Matched)
		if !ok || matched.WitnessesComplete || len(matched.Witnesses) != 0 || matched.WitnessFailure != FailureInternal || remaining < 0 {
			t.Fatalf("%s: %#v, remaining %d", expression, result.Outcome(), remaining)
		}
	}
}
