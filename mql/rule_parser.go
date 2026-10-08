package mql

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"

	"go.yaml.in/yaml/v3"
)

// MaxRuleBytes limits one rule document, the YAML file as published upstream.
const MaxRuleBytes = 128 * 1024

// Rule is one detection rule as published upstream, with revision and path it came from.
// Revision and Path come from caller, and engine does not verify either of them.
type Rule struct {
	ID        string     `json:"id" yaml:"id"`
	Name      string     `json:"name" yaml:"name"`
	Source    string     `json:"source" yaml:"source"`
	Revision  string     `json:"revision" yaml:"-"`
	Path      string     `json:"path" yaml:"-"`
	Digest    string     `json:"-" yaml:"-"`
	Condition Expression `json:"-" yaml:"-"`
}

// ParseRule reads one detection rule document, exactly as published upstream.
// Extra metadata is allowed, but documents that are not detection rules are rejected.
// Digest covers original YAML bytes, including all metadata and YAML comments.
// Mirrors sigma-go's ParseRule, which also returns a rule with its condition parsed.
// https://github.com/bradleyjkemp/sigma-go/blob/0c42bd984cf291871b99c4e34f380132bfc5980c/rule_parser.go#L290
func ParseRule(data []byte, revision, path string) (Rule, *Diagnostic) {
	var rule Rule
	if len(data) > MaxRuleBytes {
		return rule, &Diagnostic{Code: "invalid_rule_document", Message: "rule document exceeds byte limit; digest not computed", Line: 1, Column: 1}
	}
	digest := sha256.Sum256(data)
	rule.Digest = hex.EncodeToString(digest[:])

	document, err := DecodeRuleDocument(data)
	if err != nil {
		return rule, &Diagnostic{Code: "invalid_rule_document", Message: err.Error(), Line: 1, Column: 1}
	}

	rule.ID, rule.Name, rule.Source, rule.Revision, rule.Path = document.ID, document.Name, document.Source, revision, path
	if !ValidID(rule.ID) || !ValidID(rule.Name) || !ValidID(rule.Revision) || !ValidID(rule.Path) {
		return rule, DiagnosticAt(rule.Source, 0, "rule requires bounded, nonempty id, name, revision, and path")
	}
	var diagnostic *Diagnostic
	rule.Condition, diagnostic = ParseCondition(rule.Source)

	return rule, diagnostic
}

// ValidID checks the bounded, nonempty identifiers used for rules and evidence.
func ValidID(id string) bool {
	return len(id) > 0 && len(id) <= 256 && !strings.ContainsAny(id, "\r\n\x00")
}

type ruleDocument struct {
	ID     string `yaml:"id"`
	Name   string `yaml:"name"`
	Source string `yaml:"source"`
	Type   string `yaml:"type"`
}

// RuleDocument is the decoded detection document shared by parsing and inventory.
type RuleDocument = ruleDocument

// DecodeRuleDocument serves import and coverage, so both accept exactly same detection documents.
func DecodeRuleDocument(data []byte) (RuleDocument, error) {
	var document ruleDocument

	decoder := yaml.NewDecoder(bytes.NewReader(data))
	if err := decoder.Decode(&document); err != nil {
		return document, fmt.Errorf("invalid YAML: %s", err)
	}

	var extra yaml.Node
	if err := decoder.Decode(&extra); err != io.EOF {
		return document, errors.New("expected a single YAML document")
	}

	if document.Type != "rule" {
		return document, errors.New("only detection documents with type: rule are supported; global exclusions are not applied")
	}

	return document, nil
}
