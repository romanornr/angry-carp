package mql_test

import (
	"context"
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/romanornr/angry-carp/mql"
)

func compile(t *testing.T, source string) *mql.Program {
	t.Helper()
	p, err := mql.Compile(mql.Rule{ID: "test", Name: "test", Source: source, Revision: "local-test", Path: "test.yml"})
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func present(value any, id string) map[string]any {
	return map[string]any{"state": "present", "value": value, "evidence_ids": []string{id}}
}

func evidence(t *testing.T, fields map[string]any) mql.Evidence {
	t.Helper()
	data, err := json.Marshal(map[string]any{"version": 1, "fields": fields})
	if err != nil {
		t.Fatal(err)
	}
	message, err := mql.DecodeEvidence(data)
	if err != nil {
		t.Fatal(err)
	}
	return message
}

func link(id, host, path, url string) map[string]any {
	return map[string]any{"evidence_id": id, "fields": map[string]any{
		"href_url.domain.domain": present(host, id),
		"href_url.path":          present(path, id),
		"href_url.url":           present(url, id),
	}}
}

func TestDocumentedNullSemantics(t *testing.T) {
	cases := []struct{ source, want string }{
		{"true and true", "match"}, {"true and false", "no_match"}, {"true and null", "null"},
		{"false and true", "no_match"}, {"false and false", "no_match"}, {"false and null", "no_match"},
		{"null and true", "null"}, {"null and false", "no_match"}, {"null and null", "null"},
		{"true or true", "match"}, {"true or false", "match"}, {"true or null", "match"},
		{"false or true", "match"}, {"false or false", "no_match"}, {"false or null", "null"},
		{"null or true", "match"}, {"null or false", "null"}, {"null or null", "null"},
		{"not true", "no_match"}, {"not false", "match"}, {"not null", "null"},
		{"null == null", "null"}, {"null != null", "null"}, {"null is null", "match"},
		{"null is not null", "no_match"}, {"true == false", "no_match"}, {"not 'a' == 'b'", "match"},
		{"'ripple.com' not in ('ripple.com', 'ripplejobs.co.uk')", "no_match"},
		{"null not in ('ripple.com', 'ripplejobs.co.uk')", "null"},
		{"false or true and false", "no_match"},
	}
	for _, tc := range cases {
		t.Run(tc.source, func(t *testing.T) {
			result := compile(t, tc.source).Evaluate(context.Background(), mql.Evidence{})
			if result.Outcome().Kind() != tc.want {
				t.Fatalf("got %#v; want %s", result, tc.want)
			}
		})
	}
}

func TestLiteralPatternSemantics(t *testing.T) {
	cases := []struct{ source, want string }{
		{`strings.ends_with('personCC:', 'cc:', 'CC:')`, "match"},
		{`strings.ends_with('personCc:', 'cc:', 'CC:')`, "no_match"},
		{`strings.contains('abc', null, 'b')`, "match"},
		{`strings.contains('abc', null, 'z')`, "null"},
		{`strings.contains('abc', null)`, "null"},
		{`strings.contains(null, 'b')`, "null"},
		{`strings.contains('AbC', 'abc')`, "no_match"},
		{`strings.icontains('ÉCOLE', 'école')`, "match"},
		{`regex.imatch('RIPPLE', '\bripple\b')`, "match"},
		{`regex.imatch('Ripple billing', '\bripple\b')`, "no_match"},
		{`regex.imatch('ripple\n', 'ripple')`, "no_match"},
		{`strings.contains('it''s // not a comment', 'it''s')`, "match"},
		{`strings.contains("a\"b", '"')`, "match"},
		{"strings.contains // a comment\n('abc', 'b')", "match"},
	}
	for _, tc := range cases {
		t.Run(tc.source, func(t *testing.T) {
			result := compile(t, tc.source).Evaluate(context.Background(), mql.Evidence{})
			if result.Outcome().Kind() != tc.want {
				t.Fatalf("got %#v; want %s", result.Outcome(), tc.want)
			}
		})
	}
}

func TestCompleteUpstreamRules(t *testing.T) {
	cases := []struct {
		file, name, root           string
		links                      []any
		negativeRoot, negativeName string
	}{
		{"sender_suspicious_cc_display_name.yml", "PersonCC:", "example.org", []any{}, "", "PersonCc:"},
		{"impersonation_ripple.yml", "RIPPLE", "example.org", []any{}, "ripplejobs.co.uk", ""},
		{"link_redirect_redirect.yml", "Person", "example.org", []any{link("link1", "example.org", "/REDIRECT/redirect/", "https://example.org/REDIRECT/redirect/")}, "", ""},
		{"open_redirect_snapchat.yml", "Person", "example.org", []any{link("link1", "click.snapchat.com", "/", "https://click.snapchat.com/")}, "snapchat.com", ""},
		{"link_google_cloud_storage_short_filename.yml", "Person", "example.org", []any{link("link1", "storage.googleapis.com", "/bucket/ab.html", "https://storage.googleapis.com/bucket/ab.html")}, "", ""},
		{"link_9wolf_phishkit_initial_landing_uri.yml", "Person", "example.org", []any{link("link1", "example.org", "/", "https://example.org/?ai=xd")}, "", ""},
	}
	for _, tc := range cases {
		t.Run(tc.file, func(t *testing.T) {
			data, err := os.ReadFile("testdata/upstream/" + tc.file)
			if err != nil {
				t.Fatal(err)
			}
			p, _, diagnostic := mql.ImportYAML(data, "1f95e6d8e2f3153707b451812502741acbb4fe9b", tc.file)
			if diagnostic != nil {
				t.Fatal(diagnostic)
			}
			fields := map[string]any{"type.inbound": present(true, "acquisition"), "sender.display_name": present(tc.name, "from"),
				"sender.email.domain.root_domain": present(tc.root, "from"), "body.links": present(tc.links, "body")}
			result := p.Evaluate(context.Background(), evidence(t, fields))
			matched, ok := result.Outcome().(mql.Matched)
			if !ok {
				t.Fatalf("positive: %#v", result.Outcome())
			}
			if len(tc.links) > 0 && !reflect.DeepEqual(matched.Witnesses, []mql.Witness{{SourceOffset: strings.Index(p.Rule().Source, "any("), EvidenceIDs: []string{"link1"}}}) {
				t.Fatalf("witnesses: %#v", matched.Witnesses)
			}
			if tc.negativeRoot != "" {
				fields["sender.email.domain.root_domain"] = present(tc.negativeRoot, "from")
			} else if tc.negativeName != "" {
				fields["sender.display_name"] = present(tc.negativeName, "from")
			} else {
				fields["body.links"] = present([]any{link("benign", "example.org", "/invoice.html", "https://example.org/invoice.html")}, "body")
			}
			negative := p.Evaluate(context.Background(), evidence(t, fields))
			if negative.Outcome().Kind() != "no_match" {
				t.Fatalf("negative/exclusion: %#v", negative.Outcome())
			}
		})
	}
}

func TestAbsentUnavailableAndLinkWitnesses(t *testing.T) {
	p := compile(t, `any(body.links, strings.contains(.href_url.path, 'invoice'))`)
	cases := []struct {
		fields map[string]any
		want   string
	}{
		{map[string]any{}, "incomplete"},
		{map[string]any{"body.links": map[string]any{"state": "absent", "evidence_ids": []string{"body"}}}, "no_match"},
		{map[string]any{"body.links": present([]any{}, "body")}, "no_match"},
		{map[string]any{"body.links": map[string]any{"state": "unavailable", "reason": "extraction_failed"}}, "incomplete"},
		{map[string]any{"body.links": present([]any{map[string]any{"evidence_id": "link0", "fields": map[string]any{}}}, "body")}, "incomplete"},
		{map[string]any{"body.links": present([]any{map[string]any{"evidence_id": "link0", "fields": map[string]any{"href_url.path": map[string]any{"state": "absent"}}}}, "body")}, "no_match"},
	}
	for _, tc := range cases {
		result := p.Evaluate(context.Background(), evidence(t, tc.fields))
		if result.Outcome().Kind() != tc.want {
			t.Fatalf("got %#v; want %s", result.Outcome(), tc.want)
		}
	}
	message := evidence(t, map[string]any{"body.links": present([]any{
		link("benign", "example.org", "/news", "https://example.org/news"),
		link("matched", "example.org", "/invoice", "https://example.org/invoice"),
	}, "body")})
	result := p.Evaluate(context.Background(), message)
	matched, ok := result.Outcome().(mql.Matched)
	if !ok || !reflect.DeepEqual(matched.Witnesses, []mql.Witness{{SourceOffset: 0, EvidenceIDs: []string{"matched"}}}) {
		t.Fatalf("got %#v", result.Outcome())
	}
	missingDirection := compile(t, "type.inbound").Evaluate(context.Background(), mql.Evidence{})
	if !reflect.DeepEqual(missingDirection.Outcome(), mql.Incomplete{Missing: []mql.MissingField{{Field: "type.inbound", Reason: "not_supplied"}}}) {
		t.Fatalf("%#v", missingDirection.Outcome())
	}
}

func TestUnsupportedRulesAndPositions(t *testing.T) {
	cases := []string{
		"strings.contains(('a' == null), 'x')", "('a' == null) == 'x'",
		"strings.contains(null, 'x') in ('a', 'b')", "true or strings.contains(('a' == null), 'x')",
		"true or unknown.field == 'x'",
		"any(body.links, . == 'x')",
		"any(body.links, any(body.links, true))", "strings.contains(sender.display_name, sender.email.domain.domain)",
		"strings.contains(true, 'x')", "regex.imatch('x', '[')", "'x' and true", "strings.contains('x')",
		"null == body.links", "true and ('a', 'b')",
	}
	for _, source := range cases {
		p, err := mql.Compile(mql.Rule{ID: "test", Name: "test", Source: source, Revision: "local", Path: "test.yml"})
		if p != nil || err == nil || err.Code != "unsupported_rule" {
			t.Fatalf("%q: program=%v diagnostic=%v", source, p, err)
		}
	}
	_, diagnostic := mql.Compile(mql.Rule{ID: "test", Name: "test", Source: "true\nand unknown.field", Revision: "local", Path: "test.yml"})
	if diagnostic == nil || diagnostic.Line != 2 || diagnostic.Column != 5 || diagnostic.Offset != 9 {
		t.Fatalf("%#v", diagnostic)
	}
}

func TestEvidenceBoundaryRejectsContradictions(t *testing.T) {
	cases := []string{
		`{"version":2,"Version":1,"fields":{}}`,
		`{"version":1,"fields":{"type.inbound":{"state":"unavailable","State":"present","value":true,"evidence_ids":["x"]}}}`,
		`{"version":1,"fields":{"body.links":{"state":"present","evidence_ids":["body"],"value":[{"Evidence_id":"link","fields":{}}]}}}`,
		`{"version":1,"version":1,"fields":{}}`, `{"version":2,"fields":{}}`,
		`{"version":1,"fields":{"unknown":{"state":"absent"}}}`,
		`{"version":1,"fields":{"type.inbound":{"state":"present","value":"true","evidence_ids":["a"]}}}`,
		`{"version":1,"fields":{"type.inbound":{"state":"present","value":null,"evidence_ids":["a"]}}}`,
		`{"version":1,"fields":{"type.inbound":{"state":"absent","value":false,"evidence_ids":["a"]}}}`,
		`{"version":1,"fields":{"type.inbound":{"state":"unavailable","reason":"missing","value":true}}}`,
		`{"version":1,"fields":{"type.inbound":{"state":"present","value":true}}}`,
		`{"version":1,"fields":{}} {"version":1,"fields":{}}`,
	}
	for _, data := range cases {
		if _, err := mql.DecodeEvidence([]byte(data)); err == nil {
			t.Fatalf("accepted %s", data)
		}
	}
	message, err := mql.DecodeEvidence([]byte(`{"version":1,"fields":{"type.inbound":{"state":"present","value":false,"evidence_ids":["acquisition"]}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if result := compile(t, "type.inbound").Evaluate(context.Background(), message); result.Outcome().Kind() != "no_match" {
		t.Fatalf("%#v", result.Outcome())
	}
}

func TestCancellationBudgetAndReuse(t *testing.T) {
	p := compile(t, "true")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if result := p.Evaluate(ctx, mql.Evidence{}); result.Outcome().Kind() != "evaluation_error" {
		t.Fatalf("%#v", result.Outcome())
	}
	costly := compile(t, `regex.imatch(sender.display_name, '.{0,512}')`)
	result := costly.Evaluate(context.Background(), evidence(t, map[string]any{"sender.display_name": present(strings.Repeat("x", 16384), "from")}))
	if result.Outcome().Kind() != "evaluation_error" {
		t.Fatalf("budget: %#v", result.Outcome())
	}
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if r := p.Evaluate(context.Background(), mql.Evidence{}); r.Outcome().Kind() != "match" {
				t.Errorf("reuse: %#v", r.Outcome())
			}
		}()
	}
	wg.Wait()
}

func TestUninitializedResultCannotBeSerialized(t *testing.T) {
	if _, err := json.Marshal(mql.Result{}); err == nil {
		t.Fatal("serialized a result without an outcome")
	}
}

func TestNestedBooleanComparisonsDoNotExpandTheGeneratedProgram(t *testing.T) {
	source := "type.inbound"
	for range 24 {
		source = "(" + source + " == true)"
	}
	program := compile(t, source)
	for _, tc := range []struct {
		value any
		want  string
	}{{true, "match"}, {false, "no_match"}} {
		result := program.Evaluate(context.Background(), evidence(t, map[string]any{"type.inbound": present(tc.value, "direction")}))
		if result.Outcome().Kind() != tc.want {
			t.Fatalf("got %#v, want %s", result.Outcome(), tc.want)
		}
	}
	result := program.Evaluate(context.Background(), evidence(t, map[string]any{"type.inbound": map[string]any{"state": "absent", "evidence_ids": []string{"direction"}}}))
	if result.Outcome().Kind() != "null" {
		t.Fatalf("lost null through nested comparison: %#v", result.Outcome())
	}
}

func TestIndependentQuantifiersKeepTheirWitnesses(t *testing.T) {
	source := "any(body.links, strings.contains(.href_url.path, 'é')) and any(body.links, strings.contains(.href_url.path, 'second'))"
	result := compile(t, source).Evaluate(context.Background(), evidence(t, map[string]any{
		"body.links": present([]any{link("one", "example.org", "/é", "https://example.org/é"), link("two", "example.org", "/second", "https://example.org/second")}, "body"),
	}))
	matched, ok := result.Outcome().(mql.Matched)
	if !ok {
		t.Fatalf("got %#v", result.Outcome())
	}
	want := []mql.Witness{{SourceOffset: 0, EvidenceIDs: []string{"one"}}, {SourceOffset: strings.LastIndex(source, "any("), EvidenceIDs: []string{"two"}}}
	if !reflect.DeepEqual(matched.Witnesses, want) {
		t.Fatalf("got %#v, want %#v", matched.Witnesses, want)
	}
}

func TestDecidedOperandsSkipExpensiveWork(t *testing.T) {
	fragment := strings.Repeat("QUJD", 3500)
	var links []any
	for _, id := range []string{"one", "two", "three"} {
		links = append(links, map[string]any{"evidence_id": id, "fields": map[string]any{
			"href_url.fragment": present(fragment, id), "href_url.path": present("/about", id),
		}})
	}
	// Each decoded fragment costs about 6 million units to search, so three exceed the budget.
	scan := `any(strings.scan_base64(.href_url.fragment), regex.icontains(., 'x[a-z]{0,300}y'))`
	for _, tc := range []struct {
		source  string
		inbound bool
		want    string
	}{
		{`type.inbound and any(body.links, ` + scan + `)`, false, "no_match"},
		{`any(body.links, regex.icontains(.href_url.path, 'wp-admin') and ` + scan + `)`, true, "no_match"},
		{`type.inbound and any(body.links, ` + scan + `)`, true, "evaluation_error"},
	} {
		result := compile(t, tc.source).Evaluate(context.Background(), evidence(t, map[string]any{
			"type.inbound": present(tc.inbound, "direction"), "body.links": present(links, "body"),
		}))
		if result.Outcome().Kind() != tc.want {
			t.Fatalf("%s with inbound=%v: got %#v, want %s", tc.source, tc.inbound, result.Outcome(), tc.want)
		}
	}
}

func TestPatternFunctionsReproduceSublime(t *testing.T) {
	data, err := os.ReadFile("testdata/fields/pattern-functions-reference.json")
	if err != nil {
		t.Fatal(err)
	}
	var reference struct {
		Cases []struct {
			Name, Source string
			Result       any
		}
	}
	if err := json.Unmarshal(data, &reference); err != nil {
		t.Fatal(err)
	}
	outcomes := map[any]string{true: "match", false: "no_match", nil: "null"}
	for _, tc := range reference.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			p, diagnostic := mql.Compile(mql.Rule{ID: "test", Name: "test", Source: tc.Source, Revision: "local-test", Path: "test.yml"})
			if tc.Result == "error" {
				if diagnostic == nil {
					t.Fatal("compiled source Sublime fails on")
				}
				return
			}
			if diagnostic != nil {
				t.Fatal(diagnostic)
			}
			if got := p.Evaluate(context.Background(), mql.Evidence{}).Outcome().Kind(); got != outcomes[tc.Result] {
				t.Fatalf("got %s, Sublime returned %v", got, tc.Result)
			}
		})
	}
}
