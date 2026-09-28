// mql-engine imports original Sublime rule files and evaluates explicit evidence.
// It has no network or mailbox acquisition path and does not assign warning levels.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"time"

	"github.com/romanornr/angry-carp/mql"
)

type reportedRule struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Source   *string `json:"source,omitempty"`
	Revision string  `json:"revision"`
	Path     string  `json:"path"`
}

type imported struct {
	Rule         reportedRule     `json:"rule"`
	SHA256       string           `json:"yaml_sha256"`
	Requirements mql.Requirements `json:"requirements"`
}
type rejected struct {
	Path       string          `json:"path"`
	SHA256     string          `json:"yaml_sha256"`
	Diagnostic *mql.Diagnostic `json:"diagnostic"`
}
type report struct {
	Version     string       `json:"engine_version"`
	Exclusions  string       `json:"exclusion_policy"`
	Supported   []imported   `json:"supported"`
	Unsupported []rejected   `json:"unsupported"`
	Results     []mql.Result `json:"results,omitempty"`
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
	if len(args) == 0 || args[0] != "import" && args[0] != "evaluate" {
		return fmt.Errorf("usage: mql-engine <import|evaluate> --rules DIRECTORY --revision REVISION")
	}
	flags := flag.NewFlagSet("mql-engine "+args[0], flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	directory := flags.String("rules", "", "directory of unchanged YAML rules")
	revision := flags.String("revision", "", "source revision recorded in the report")
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	if *directory == "" || *revision == "" || flags.NArg() != 0 {
		return fmt.Errorf("--rules and --revision are required; no positional arguments allowed")
	}
	var message mql.Evidence
	if args[0] == "evaluate" {
		data, err := readEvidence(ctx, input)
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		message, err = mql.DecodeEvidence(data)
		if err != nil {
			return fmt.Errorf("invalid evidence: %w", err)
		}
	}
	result := report{Version: mql.Version, Exclusions: "individual_rules_only; global simulation exclusions are not applied", Supported: []imported{}, Unsupported: []rejected{}}
	ids := make(map[string]bool)
	files := 0
	err := filepath.WalkDir(*directory, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("rule directory must not contain symbolic links: %s", path)
		}
		if entry.IsDir() {
			return nil
		}
		if !strings.HasSuffix(path, ".yml") && !strings.HasSuffix(path, ".yaml") {
			return nil
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("rule input must be a regular file: %s", path)
		}
		files++
		if files > 2048 {
			return fmt.Errorf("rule collection exceeds 2048 documents")
		}
		data, err := readRule(path)
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(*directory, path)
		if err != nil {
			return err
		}
		program, hash, diagnostic := mql.ImportYAML(data, *revision, filepath.ToSlash(relative))
		if diagnostic != nil {
			result.Unsupported = append(result.Unsupported, rejected{filepath.ToSlash(relative), hash, diagnostic})
			return nil
		}
		rule := program.Rule()
		if ids[rule.ID] {
			return fmt.Errorf("duplicate supported rule ID %s", rule.ID)
		}
		ids[rule.ID] = true
		record := reportedRule{ID: rule.ID, Name: rule.Name, Revision: rule.Revision, Path: rule.Path}
		if args[0] == "import" {
			record.Source = &rule.Source
		}
		result.Supported = append(result.Supported, imported{record, hash, program.Requirements()})
		if args[0] == "evaluate" {
			result.Results = append(result.Results, program.Evaluate(ctx, message))
		}
		return nil
	})
	if err != nil {
		return err
	}
	if files == 0 {
		return fmt.Errorf("no YAML rule documents found")
	}
	encoder := json.NewEncoder(output)
	encoder.SetIndent("", "  ")
	return encoder.Encode(result)
}

func readRule(path string) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, mql.MaxRuleBytes+1))
}

// A close cannot interrupt every inherited stdin descriptor. Keep cancellation
// independent of the read; main exits even when the OS leaves that read blocked.
func readEvidence(ctx context.Context, input io.ReadCloser) ([]byte, error) {
	type readResult struct {
		data []byte
		err  error
	}
	done := make(chan readResult, 1)
	go func() {
		data, err := io.ReadAll(io.LimitReader(input, mql.MaxEvidenceBytes+1))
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
