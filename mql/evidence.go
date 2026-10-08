package mql

// Evidence separates missing value from value caller could not extract.
// Missing value is MQL null, and rule runs anyway with that null value.
// Value caller could not extract stops evaluation, which reports incomplete.
// This package does not verify where any caller evidence came from.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"
)

// MaxEvidenceBytes limits the evidence JSON for one message.
const MaxEvidenceBytes = 1024 * 1024
const maxStringBytes = 256 * 1024

// Query entries keep 16 KiB. Measurements raised only text fields such as body.html.raw.
const maxQueryStringBytes = 16 * 1024
const maxLinks = 512

// rootFields lists fields evidence may contain, with kind of value each one holds.
// Decoding, translation and evaluation all read this table and linkFields.
var rootFields = map[string]valueKind{
	"type.inbound":                        booleanValue,
	"recipients.to[0].email.domain.valid": booleanValue,
	"recipients.to[0].email.email":        stringValue,
	"sender.display_name":                 stringValue,
	"sender.email.domain.domain":          stringValue,
	"sender.email.domain.root_domain":     stringValue,
	"subject.base":                        stringValue,
	"body.html.raw":                       stringValue,
	"body.links":                          linksValue,
}
var linkFields = map[string]valueKind{
	"href_url.url":                  stringValue,
	"href_url.path":                 stringValue,
	"href_url.fragment":             stringValue,
	"href_url.domain.domain":        stringValue,
	"href_url.query_params_decoded": queryValue,
	"href_url.query_params":         stringValue,
	"href_url.domain.root_domain":   stringValue,
	"display_text":                  stringValue,
}

type datum interface{ isDatum() }
type textDatum string

func (textDatum) isDatum() {}

type boolDatum bool

func (boolDatum) isDatum() {}

type linksDatum []link

func (linksDatum) isDatum() {}

type queryDatum map[string][]string

func (queryDatum) isDatum() {}

type wireQuery struct {
	Key    string   `json:"key"`
	Values []string `json:"values"`
}

type inputField interface{ isField() }
type present struct {
	value    datum
	evidence []string
}

func (present) isField() {}

type absent struct{ evidence []string }

func (absent) isField() {}

type unavailable struct{ reason string }

func (unavailable) isField() {}

type link struct {
	id     string
	fields map[string]inputField
}

// Evidence holds one message's fields, and it is read-only after DecodeEvidence.
// Its zero value supplies no fields, so every rule that reads a field is incomplete.
type Evidence struct{ fields map[string]inputField }

type wireMessage struct {
	Version int                        `json:"version"`
	Fields  map[string]json.RawMessage `json:"fields"`
}
type wireField struct {
	State       string          `json:"state"`
	Value       json.RawMessage `json:"value"`
	EvidenceIDs []string        `json:"evidence_ids"`
	Reason      string          `json:"reason"`
}
type wireLink struct {
	EvidenceID string                     `json:"evidence_id"`
	Fields     map[string]json.RawMessage `json:"fields"`
}

// DecodeEvidence validates versioned evidence JSON, types, states, and limits.
// Unknown paths are rejected so a misspelled input cannot become silent null.
func DecodeEvidence(data []byte) (Evidence, error) {
	if len(data) > MaxEvidenceBytes || !utf8.Valid(data) {
		return Evidence{}, fmt.Errorf("message must be UTF-8 JSON of at most %d bytes", MaxEvidenceBytes)
	}

	if err := checkJSON(data); err != nil {
		return Evidence{}, err
	}

	var wire wireMessage
	if err := strictJSON(data, &wire); err != nil {
		return Evidence{}, err
	}

	if wire.Version != 1 || wire.Fields == nil {
		return Evidence{}, fmt.Errorf("expected evidence version 1 and a fields object")
	}

	message := Evidence{fields: make(map[string]inputField, len(wire.Fields))}
	for path, raw := range wire.Fields {
		kind, ok := rootFields[path]
		if !ok {
			return Evidence{}, fmt.Errorf("unknown evidence field %q", path)
		}

		field, err := decodeField(raw, kind, "")
		if err != nil {
			return Evidence{}, fmt.Errorf("%s: %w", path, err)
		}
		message.fields[path] = field
	}

	return message, nil
}

func decodeField(raw []byte, kind valueKind, inheritedID string) (inputField, error) {
	var wire wireField
	if err := strictJSON(raw, &wire); err != nil {
		return nil, err
	}

	if wire.State == "unavailable" {
		if len(wire.Value) != 0 || len(wire.EvidenceIDs) != 0 || wire.Reason == "" || len(wire.Reason) > 256 {
			return nil, fmt.Errorf("unavailable requires a reason and forbids value/evidence_ids")
		}

		return unavailable{wire.Reason}, nil
	}

	if wire.State != "present" && wire.State != "absent" {
		return nil, fmt.Errorf("state must be present, absent, or unavailable")
	}

	if wire.Reason != "" {
		return nil, fmt.Errorf("reason is only valid for unavailable fields")
	}

	if len(wire.EvidenceIDs) == 0 && inheritedID != "" {
		wire.EvidenceIDs = []string{inheritedID}
	}

	if len(wire.EvidenceIDs) == 0 || len(wire.EvidenceIDs) > 16 {
		return nil, fmt.Errorf("present and absent fields require 1 to 16 evidence IDs")
	}

	for _, id := range wire.EvidenceIDs {
		if !validID(id) {
			return nil, fmt.Errorf("invalid evidence ID")
		}
	}

	if wire.State == "absent" {
		if len(wire.Value) != 0 {
			return nil, fmt.Errorf("absent field must omit value")
		}

		return absent{wire.EvidenceIDs}, nil
	}

	if len(wire.Value) == 0 || bytes.Equal(bytes.TrimSpace(wire.Value), []byte("null")) {
		return nil, fmt.Errorf("present field requires a non-null value")
	}

	switch kind {
	case stringValue:
		var value string
		if err := strictJSON(wire.Value, &value); err != nil {
			return nil, fmt.Errorf("expected string")
		}

		if len(value) > maxStringBytes {
			return nil, fmt.Errorf("string exceeds %d bytes", maxStringBytes)
		}

		return present{textDatum(value), wire.EvidenceIDs}, nil
	case booleanValue:
		var value bool
		if err := strictJSON(wire.Value, &value); err != nil {
			return nil, fmt.Errorf("expected boolean")
		}

		return present{boolDatum(value), wire.EvidenceIDs}, nil
	case queryValue:
		var entries []wireQuery
		if err := strictJSON(wire.Value, &entries); err != nil {
			return nil, err
		}

		if len(entries) > 512 {
			return nil, fmt.Errorf("too many query keys")
		}
		value := make(queryDatum, len(entries))
		count := 0

		for _, entry := range entries {
			if _, exists := value[entry.Key]; exists {
				return nil, fmt.Errorf("duplicate query key")
			}

			if len(entry.Key) > maxQueryStringBytes || entry.Values == nil {
				return nil, fmt.Errorf("query requires bounded keys and value arrays")
			}

			count += len(entry.Values)
			if count > 512 {
				return nil, fmt.Errorf("too many query values")
			}

			for _, text := range entry.Values {
				if len(text) > maxQueryStringBytes {
					return nil, fmt.Errorf("query value exceeds limit")
				}
			}
			value[entry.Key] = entry.Values
		}

		return present{value, wire.EvidenceIDs}, nil
	case linksValue:
		var entries []wireLink
		if err := strictJSON(wire.Value, &entries); err != nil {
			return nil, err
		}

		if len(entries) > maxLinks {
			return nil, fmt.Errorf("too many links")
		}
		links := make(linksDatum, 0, len(entries))

		ids := make(map[string]bool)
		for _, entry := range entries {
			if !validID(entry.EvidenceID) || ids[entry.EvidenceID] {
				return nil, fmt.Errorf("link evidence IDs must be valid and unique")
			}
			ids[entry.EvidenceID] = true

			item := link{id: entry.EvidenceID, fields: make(map[string]inputField)}
			if entry.Fields == nil {
				return nil, fmt.Errorf("link requires a fields object")
			}

			for path, raw := range entry.Fields {
				kind, ok := linkFields[path]
				if !ok {
					return nil, fmt.Errorf("unknown link field %q", path)
				}

				value, err := decodeField(raw, kind, entry.EvidenceID)
				if err != nil {
					return nil, fmt.Errorf("link %s %s: %w", entry.EvidenceID, path, err)
				}
				item.fields[path] = value
			}
			links = append(links, item)
		}

		return present{links, wire.EvidenceIDs}, nil
	default:
		return nil, fmt.Errorf("unsupported input type")
	}
}

func validID(id string) bool {
	return len(id) > 0 && len(id) <= 256 && !strings.ContainsAny(id, "\r\n\x00")
}

func strictJSON(data []byte, target any) error {
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()

	if err := d.Decode(target); err != nil {
		return err
	}

	if err := d.Decode(new(any)); err != io.EOF {
		return fmt.Errorf("expected one JSON value")
	}

	return nil
}

// checkJSON rejects duplicate keys, keys with several spellings, and deeply nested data.
// encoding/json alone keeps last duplicate, which would hide ambiguous evidence from rules.
func checkJSON(data []byte) error {
	d := json.NewDecoder(bytes.NewReader(data))
	var read func(int) error

	read = func(depth int) error {
		if depth > 32 {
			return fmt.Errorf("JSON nesting exceeds limit")
		}

		t, err := d.Token()
		if err != nil {
			return err
		}

		delim, ok := t.(json.Delim)
		if !ok {
			return nil
		}

		switch delim {
		case '{':
			seen := make(map[string]bool)

			for d.More() {
				key, err := d.Token()
				if err != nil {
					return err
				}

				name, ok := key.(string)
				if !ok || seen[name] {
					return fmt.Errorf("invalid or duplicate JSON key")
				}

				for _, char := range name {
					if !(char >= 'a' && char <= 'z' || char >= '0' && char <= '9' || char == '.' || char == '_' || char == '[' || char == ']') {
						return fmt.Errorf("noncanonical JSON key %q", name)
					}
				}
				seen[name] = true

				if err := read(depth + 1); err != nil {
					return err
				}
			}
		case '[':
			for d.More() {
				if err := read(depth + 1); err != nil {
					return err
				}
			}
		default:
			return fmt.Errorf("unexpected JSON delimiter")
		}
		_, err = d.Token()

		return err
	}
	if err := read(0); err != nil {
		return err
	}

	if _, err := d.Token(); err != io.EOF {
		return fmt.Errorf("expected one JSON value")
	}

	return nil
}
