// mql-engine imports original Sublime rule files and evaluates explicit evidence.
// It has no network or mailbox acquisition path and does not assign warning levels.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"time"

	"github.com/romanornr/angry-carp/mql"
	"github.com/romanornr/angry-carp/mql/evaluator"
)

type reportedRule struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Source   *string `json:"source,omitempty"`
	Revision string  `json:"revision"`
	Path     string  `json:"path"`
}

type imported struct {
	Rule         reportedRule           `json:"rule"`
	SHA256       string                 `json:"yaml_sha256"`
	Requirements evaluator.Requirements `json:"requirements"`
}
type rejected struct {
	Path       string          `json:"path"`
	SHA256     string          `json:"yaml_sha256"`
	Diagnostic *mql.Diagnostic `json:"diagnostic"`
}
type report struct {
	Version     string             `json:"engine_version"`
	Exclusions  string             `json:"exclusion_policy"`
	Supported   []imported         `json:"supported"`
	Unsupported []rejected         `json:"unsupported"`
	Results     []evaluator.Result `json:"results,omitempty"`
}

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
	defer cancel()

	if err := run(ctx, os.Args[1:], os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
}

func run(ctx context.Context, args []string, input io.ReadCloser, output io.Writer) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	if len(args) == 0 || args[0] != "import" && args[0] != "evaluate" && args[0] != "coverage" {
		return fmt.Errorf("usage: mql-engine <import|evaluate|coverage> --rules DIRECTORY --revision REVISION")
	}
	mode := args[0]
	flags := flag.NewFlagSet("mql-engine "+mode, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	directory := flags.String("rules", "", "directory of unchanged YAML rules")

	revision := flags.String("revision", "", "source revision recorded in the report")
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}

	if *directory == "" || *revision == "" || flags.NArg() != 0 {
		return fmt.Errorf("--rules and --revision are required; no positional arguments allowed")
	}

	var coverage []coveredRule
	var message evaluator.Evidence

	if mode == "evaluate" {
		data, err := readEvidence(ctx, input)
		if err != nil {
			return err
		}

		if ctx.Err() != nil {
			return ctx.Err()
		}

		message, err = evaluator.DecodeEvidence(data)
		if err != nil {
			return fmt.Errorf("invalid evidence: %w", err)
		}
	}
	result := report{Version: evaluator.Version, Exclusions: "individual_rules_only; global simulation exclusions are not applied", Supported: []imported{}, Unsupported: []rejected{}}
	ids := make(map[string]bool)
	// Thread one message allowance through the existing traversal, as in Kubernetes admission.
	// https://github.com/kubernetes/kubernetes/blob/f78e722310e50bcaca9276be22276d9e91d91308/staging/src/k8s.io/apiserver/pkg/admission/plugin/cel/condition.go#L65-L91
	remainingBudget := evaluator.MessageCostLimit

	err := walkRuleDocuments(ctx, *directory, func(relative string, data []byte) error {
		rule, diagnostic := mql.ParseRule(data, *revision, relative)

		var program *evaluator.Program
		if diagnostic == nil {
			program, diagnostic = evaluator.Compile(rule)
		}

		if mode == "coverage" {
			coverage = append(coverage, coverageFor(relative, data, diagnostic))
			return nil
		}

		if diagnostic != nil {
			result.Unsupported = append(result.Unsupported, rejected{relative, rule.Digest, diagnostic})
			return nil
		}

		if ids[rule.ID] {
			return fmt.Errorf("duplicate supported rule ID %s", rule.ID)
		}
		ids[rule.ID] = true

		record := reportedRule{ID: rule.ID, Name: rule.Name, Revision: rule.Revision, Path: rule.Path}
		if mode == "import" {
			record.Source = &rule.Source
		}

		result.Supported = append(result.Supported, imported{record, rule.Digest, program.Requirements()})
		if mode == "evaluate" {
			evaluation, remaining := program.Evaluate(ctx, message, remainingBudget)
			remainingBudget = remaining
			result.Results = append(result.Results, evaluation)
		}

		return nil
	})
	if err != nil {
		return err
	}
	encoder := json.NewEncoder(output)
	encoder.SetIndent("", "  ")

	if mode == "coverage" {
		return encoder.Encode(coverageReport{Version: evaluator.Version, Revision: *revision, Summary: summarizeCoverage(coverage), Rules: coverage})
	}

	return encoder.Encode(result)
}

// readEvidence never makes cancellation wait, since closing stdin cannot interrupt every read.
// main then exits even when operating system leaves that stdin read blocked forever.
func readEvidence(ctx context.Context, input io.ReadCloser) ([]byte, error) {
	type readResult struct {
		data []byte
		err  error
	}
	done := make(chan readResult, 1)
	go func() {
		data, err := io.ReadAll(io.LimitReader(input, evaluator.MaxEvidenceBytes+1))
		done <- readResult{data, err}
	}()

	select {
	case result := <-done:
		return result.data, result.err
	case <-ctx.Done():
		_ = input.Close()
		return nil, ctx.Err()
	}
}
