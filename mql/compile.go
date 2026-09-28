// Package mql imports a documented subset of Sublime MQL into CEL-Go.
// It evaluates explicit evidence locally, without extracting mail or assigning verdicts.
package mql

import (
	"fmt"

	"cel.dev/cel-go/cel"
	"cel.dev/cel-go/common"
	"cel.dev/cel-go/common/ast"
	exprpb "google.golang.org/genproto/googleapis/api/expr/v1alpha1"
)

const Version = "mql-subset-1"
const evaluationCostLimit = 200_000

// Rule keeps original MQL and attribution. Revision and Path describe the source
// supplied by the caller; the engine does not authenticate a remote repository.
type Rule struct {
	ID       string `json:"id" yaml:"id"`
	Name     string `json:"name" yaml:"name"`
	Source   string `json:"source" yaml:"source"`
	Revision string `json:"revision" yaml:"-"`
	Path     string `json:"path" yaml:"-"`
}

// Program is immutable and can be reused for concurrent message evaluations.
type Program struct {
	rule      Rule
	needed    Requirements
	program   cel.Program
	witnesses []witnessProgram
}

func (p *Program) Rule() Rule { return p.rule }
func (p *Program) Requirements() Requirements {
	return Requirements{Fields: append([]string{}, p.needed.Fields...), Functions: append([]string{}, p.needed.Functions...)}
}

// Compile rejects the whole rule if any part falls outside the supported subset.
func Compile(rule Rule) (*Program, *Diagnostic) {
	if !validID(rule.ID) || !validID(rule.Name) || !validID(rule.Revision) || !validID(rule.Path) {
		return nil, diagnostic(rule.Source, 0, "rule requires bounded, nonempty id, name, revision, and path")
	}
	root, err := parse(rule.Source)
	if err != nil {
		return nil, err
	}
	source := common.NewStringSource(rule.Source, rule.Path)
	c := &compiler{source: rule.Source, factory: ast.NewExprFactory(), sourceInfo: ast.NewSourceInfo(source), fields: make(map[string]bool), functions: make(map[string]bool), patternCosts: make(map[string]uint64)}
	value, err := c.lower(root, nil, 0)
	if err != nil {
		return nil, err
	}
	rootExpr, ok := (expressionBuilder{c, root.position()}).truth(value)
	if !ok {
		return nil, diagnostic(rule.Source, root.position(), "rule must produce a boolean or null")
	}
	options := append(environmentOptions(), c.options...)
	env, envErr := cel.NewEnv(options...)
	if envErr != nil {
		return nil, internalDiagnostic(rule.Source, envErr)
	}
	build := func(expression ast.Expr) (cel.Program, error) {
		native := ast.NewAST(expression, c.sourceInfo)
		if ast.NodeCount(native) > maxCELNodes {
			return nil, fmt.Errorf("generated expression exceeds node limit")
		}
		// Checking mutates expressions. Give each executable its own tree and IDs,
		// retaining locations when a source expression occurs in more than one place.
		// https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/cel/optimizer.go#L80-L129
		copied := c.factory.CopyExpr(expression)
		info := ast.NewSourceInfo(source)
		var nextID int64
		copied.RenumberIDs(func(oldID int64) int64 {
			nextID++
			offset, _ := c.sourceInfo.GetOffsetRange(oldID)
			info.SetOffsetRange(nextID, offset)
			return nextID
		})
		protoExpr, err := ast.ExprToProto(copied)
		if err != nil {
			return nil, err
		}
		protoInfo, err := ast.SourceInfoToProto(info)
		if err != nil {
			return nil, err
		}
		input := cel.ParsedExprToAstWithSource(&exprpb.ParsedExpr{Expr: protoExpr, SourceInfo: protoInfo}, source)
		checked, issues := env.Check(input)
		if issues != nil && issues.Err() != nil {
			return nil, issues.Err()
		}
		return env.Program(checked, cel.CostTracking(functionCost(c.patternCosts)), cel.CostLimit(evaluationCostLimit), cel.InterruptCheckFrequency(16))
	}
	program, buildErr := build(rootExpr)
	if buildErr != nil {
		return nil, internalDiagnostic(rule.Source, buildErr)
	}
	result := &Program{rule: rule, needed: Requirements{keys(c.fields), keys(c.functions)}, program: program}
	for _, witness := range c.witnesses {
		program, buildErr := build(witness.expr)
		if buildErr != nil {
			return nil, internalDiagnostic(rule.Source, buildErr)
		}
		result.witnesses = append(result.witnesses, witnessProgram{witness.offset, program})
	}
	return result, nil
}

func internalDiagnostic(source string, err error) *Diagnostic {
	d := diagnostic(source, 0, "CEL translation failed: "+err.Error())
	d.Code = "compiler_error"
	return d
}
