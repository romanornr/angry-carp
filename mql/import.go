package mql

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"

	"go.yaml.in/yaml/v3"
)

// MaxRuleBytes limits one rule document, the YAML file as published upstream.
const MaxRuleBytes = 128 * 1024

// ImportYAML reads one detection rule document, exactly as published upstream.
// Extra metadata is allowed, but documents that are not detection rules are rejected.
// The digest covers the original YAML bytes, including metadata and comments.
func ImportYAML(data []byte, revision, path string) (*Program, string, *Diagnostic) {
	if len(data) > MaxRuleBytes {
		return nil, "", &Diagnostic{Code: "invalid_rule_document", Message: "rule document exceeds byte limit; digest not computed", Line: 1, Column: 1}
	}
	digest := sha256.Sum256(data)
	hash := hex.EncodeToString(digest[:])
	reject := func(message string) (*Program, string, *Diagnostic) {
		return nil, hash, &Diagnostic{Code: "invalid_rule_document", Message: message, Line: 1, Column: 1}
	}
	document, err := decodeRule(data)
	if err != nil {
		return reject(err.Error())
	}
	program, diagnostic := Compile(Rule{ID: document.ID, Name: document.Name, Source: document.Source, Revision: revision, Path: path})
	return program, hash, diagnostic
}

type ruleDocument struct {
	ID     string `yaml:"id"`
	Name   string `yaml:"name"`
	Source string `yaml:"source"`
	Type   string `yaml:"type"`
}

// Import and coverage share this, so both read exactly one detection document by the same rules.
func decodeRule(data []byte) (ruleDocument, error) {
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
