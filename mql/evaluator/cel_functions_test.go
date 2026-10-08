package evaluator

import (
	"testing"

	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
)

func TestEngineFunctionWithoutCostSpendsTheWholeBudget(t *testing.T) {
	if cost := (functionCost{}).CallCost("", "mql_unknown_string", []ref.Val{types.String("x")}, nil); cost == nil || *cost <= evaluationCostLimit {
		t.Fatalf("unmetered engine function: %v", cost)
	}

	if cost := (functionCost{}).CallCost("", "contains_string", nil, nil); cost != nil {
		t.Fatalf("CEL's own function lost its estimate: %v", *cost)
	}
}
