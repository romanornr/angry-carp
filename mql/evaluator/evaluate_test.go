package evaluator_test

import (
	"context"
	"encoding/json"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/romanornr/angry-carp/mql"
	"github.com/romanornr/angry-carp/mql/evaluator"
)

func compileSource(source string) (*evaluator.Program, *mql.Diagnostic) {
	condition, diagnostic := mql.ParseCondition(source)
	if diagnostic != nil {
		return nil, diagnostic
	}

	return evaluator.Compile(mql.Rule{ID: "test", Name: "test", Source: source, Revision: "local-test", Path: "test.yml", Condition: condition})
}

func compile(t *testing.T, source string) *evaluator.Program {
	t.Helper()

	p, err := compileSource(source)
	if err != nil {
		t.Fatal(err)
	}

	return p
}

func fixtureProgram(t *testing.T, folder, file string) *evaluator.Program {
	t.Helper()

	data, err := os.ReadFile("../testdata/" + folder + "/" + file)
	if err != nil {
		t.Fatal(err)
	}

	rule, diagnostic := mql.ParseRule(data, "1f95e6d8e2f3153707b451812502741acbb4fe9b", file)
	if diagnostic != nil {
		t.Fatal(diagnostic)
	}

	program, diagnostic := evaluator.Compile(rule)
	if diagnostic != nil {
		t.Fatal(diagnostic)
	}

	return program
}

func checkKind(t *testing.T, p *evaluator.Program, message evaluator.Evidence, want string) evaluator.Outcome {
	t.Helper()

	result, _ := p.Evaluate(context.Background(), message, evaluator.MessageCostLimit)

	got := result.Outcome()
	if got.Kind() != want {
		t.Errorf("%s: got %#v, want %s", p.Rule().Source, got, want)
	}

	return got
}

func checkLink(t *testing.T, p *evaluator.Program, message evaluator.Evidence, want, id string) {
	t.Helper()

	got := checkKind(t, p, message, want)
	if want != "match" {
		return
	}

	match, ok := got.(evaluator.Matched)

	witnesses := []evaluator.Witness{{SourceOffset: strings.Index(p.Rule().Source, "any("), EvidenceIDs: []string{id}}}
	if !ok || !match.WitnessesComplete || !reflect.DeepEqual(match.Witnesses, witnesses) {
		t.Errorf("%s: got %#v, want witnesses %#v", p.Rule().Source, got, witnesses)
	}
}

type expressionCase struct{ source, want string }

func checkExpressions(t *testing.T, cases []expressionCase) {
	t.Helper()

	for _, tc := range cases {
		t.Run(tc.source, func(t *testing.T) {
			checkKind(t, compile(t, tc.source), evaluator.Evidence{}, tc.want)
		})
	}
}

func checkUnsupported(t *testing.T, sources []string) {
	t.Helper()

	for _, source := range sources {
		p, diagnostic := compileSource(source)
		if p != nil || diagnostic == nil || diagnostic.Code != "unsupported_rule" {
			t.Fatalf("%q: program=%v diagnostic=%v", source, p, diagnostic)
		}
	}
}

func concurrently(count int, check func()) {
	var wg sync.WaitGroup

	for range count {
		wg.Add(1)
		go func() {
			defer wg.Done()
			check()
		}()
	}
	wg.Wait()
}

func present(value any, id string) map[string]any {
	return map[string]any{"state": "present", "value": value, "evidence_ids": []string{id}}
}

func evidence(t *testing.T, fields map[string]any) evaluator.Evidence {
	t.Helper()

	data, err := json.Marshal(map[string]any{"version": 1, "fields": fields})
	if err != nil {
		t.Fatal(err)
	}

	message, err := evaluator.DecodeEvidence(data)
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
	checkExpressions(t, []expressionCase{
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
	})
}

func TestLiteralPatternSemantics(t *testing.T) {
	checkExpressions(t, []expressionCase{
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
	})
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
			p := fixtureProgram(t, "upstream", tc.file)
			fields := map[string]any{"type.inbound": present(true, "acquisition"), "sender.display_name": present(tc.name, "from"),
				"sender.email.domain.root_domain": present(tc.root, "from"), "body.links": present(tc.links, "body")}

			message := evidence(t, fields)
			if len(tc.links) > 0 {
				checkLink(t, p, message, "match", "link1")
			} else {
				checkKind(t, p, message, "match")
			}

			if tc.negativeRoot != "" {
				fields["sender.email.domain.root_domain"] = present(tc.negativeRoot, "from")
			} else if tc.negativeName != "" {
				fields["sender.display_name"] = present(tc.negativeName, "from")
			} else {
				fields["body.links"] = present([]any{link("benign", "example.org", "/invoice.html", "https://example.org/invoice.html")}, "body")
			}

			checkKind(t, p, evidence(t, fields), "no_match")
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
		checkKind(t, p, evidence(t, tc.fields), tc.want)
	}
	message := evidence(t, map[string]any{"body.links": present([]any{
		link("benign", "example.org", "/news", "https://example.org/news"),
		link("matched", "example.org", "/invoice", "https://example.org/invoice"),
	}, "body")})
	checkLink(t, p, message, "match", "matched")

	missingDirection, _ := compile(t, "type.inbound").Evaluate(context.Background(), evaluator.Evidence{}, evaluator.MessageCostLimit)
	if !reflect.DeepEqual(missingDirection.Outcome(), evaluator.Incomplete{Missing: []evaluator.MissingField{{Field: "type.inbound", Reason: "not_supplied"}}}) {
		t.Fatalf("%#v", missingDirection.Outcome())
	}
}

func TestUnsupportedRulesAndPositions(t *testing.T) {
	checkUnsupported(t, []string{
		"strings.contains(('a' == null), 'x')", "('a' == null) == 'x'",
		"strings.contains(null, 'x') in ('a', 'b')", "true or strings.contains(('a' == null), 'x')",
		"true or unknown.field == 'x'",
		"any(body.links, . == 'x')",
		"any(body.links, any(body.links, true))", "strings.contains(sender.display_name, sender.email.domain.domain)",
		"strings.contains(true, 'x')", "regex.imatch('x', '[')", "'x' and true", "strings.contains('x')",
		"null == body.links", "true and ('a', 'b')",
	})

	_, diagnostic := compileSource("true\nand unknown.field")
	if diagnostic == nil || diagnostic.Line != 2 || diagnostic.Column != 5 || diagnostic.Offset != 9 {
		t.Fatalf("%#v", diagnostic)
	}
}

func TestCallDiagnosticsCheckArityBeforeArguments(t *testing.T) {
	for _, tc := range []struct{ source, want string }{
		{"any(unknown.field)", "any requires an array and predicate"},
		{"length(unknown.field, true)", "collection function requires one argument"},
		{"strings.scan_base64(unknown.field, true)", "scan_base64 supports only its default options"},
		{"strings.contains(unknown.field)", "function requires a source and 1 to 32 patterns"},
		{"unknown.fn(unknown.field)", "unsupported function: unknown.fn"},
	} {
		p, diagnostic := compileSource(tc.source)
		if p != nil || diagnostic == nil || diagnostic.Code != "unsupported_rule" || diagnostic.Offset != 0 || diagnostic.Message != tc.want {
			t.Errorf("%s: got %#v, want %s at the call", tc.source, diagnostic, tc.want)
		}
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
		if _, err := evaluator.DecodeEvidence([]byte(data)); err == nil {
			t.Fatalf("accepted %s", data)
		}
	}

	message, err := evaluator.DecodeEvidence([]byte(`{"version":1,"fields":{"type.inbound":{"state":"present","value":false,"evidence_ids":["acquisition"]}}}`))
	if err != nil {
		t.Fatal(err)
	}

	checkKind(t, compile(t, "type.inbound"), message, "no_match")
}

func TestCancellationBudgetAndReuse(t *testing.T) {
	p := compile(t, "true")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	if result, remaining := p.Evaluate(ctx, evaluator.Evidence{}, evaluator.MessageCostLimit); result.Outcome() != (evaluator.EvaluationError{Reason: evaluator.FailureCancelled}) || remaining != evaluator.MessageCostLimit {
		t.Fatalf("%#v", result.Outcome())
	}
	costly := compile(t, `regex.imatch(sender.display_name, '.{0,512}')`)

	result, _ := costly.Evaluate(context.Background(), evidence(t, map[string]any{"sender.display_name": present(strings.Repeat("x", 128*1024), "from")}), evaluator.MessageCostLimit)
	if result.Outcome() != (evaluator.EvaluationError{Reason: evaluator.FailureCostLimit}) {
		t.Fatalf("budget: %#v", result.Outcome())
	}

	concurrently(20, func() {
		checkKind(t, p, evaluator.Evidence{}, "match")
	})
}

func TestUninitializedResultCannotBeSerialized(t *testing.T) {
	if _, err := json.Marshal(evaluator.Result{}); err == nil {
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
		field any
		want  string
	}{
		{present(true, "direction"), "match"},
		{present(false, "direction"), "no_match"},
		{map[string]any{"state": "absent", "evidence_ids": []string{"direction"}}, "null"},
	} {
		checkKind(t, program, evidence(t, map[string]any{"type.inbound": tc.field}), tc.want)
	}
}

func TestIndependentQuantifiersKeepTheirWitnesses(t *testing.T) {
	source := "any(body.links, strings.contains(.href_url.path, 'é')) and any(body.links, strings.contains(.href_url.path, 'second'))"
	result, _ := compile(t, source).Evaluate(context.Background(), evidence(t, map[string]any{
		"body.links": present([]any{link("one", "example.org", "/é", "https://example.org/é"), link("two", "example.org", "/second", "https://example.org/second")}, "body"),
	}), evaluator.MessageCostLimit)

	matched, ok := result.Outcome().(evaluator.Matched)
	if !ok {
		t.Fatalf("got %#v", result.Outcome())
	}

	want := []evaluator.Witness{{SourceOffset: 0, EvidenceIDs: []string{"one"}}, {SourceOffset: strings.LastIndex(source, "any("), EvidenceIDs: []string{"two"}}}
	if !reflect.DeepEqual(matched.Witnesses, want) {
		t.Fatalf("got %#v, want %#v", matched.Witnesses, want)
	}
}

func TestDecidedOperandsSkipExpensiveWork(t *testing.T) {
	fragment := strings.Repeat("QUJD", 3500)
	var links []any

	for i := range 20 {
		id := "link" + strconv.Itoa(i)
		links = append(links, map[string]any{"evidence_id": id, "fields": map[string]any{
			"href_url.fragment": present(fragment, id), "href_url.path": present("/about", id),
		}})
	}
	// Each decoded fragment costs about 6 million units to search, so twenty exceed 100 million.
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
		result, _ := compile(t, tc.source).Evaluate(context.Background(), evidence(t, map[string]any{
			"type.inbound": present(tc.inbound, "direction"), "body.links": present(links, "body"),
		}), evaluator.MessageCostLimit)
		if result.Outcome().Kind() != tc.want {
			t.Fatalf("%s with inbound=%v: got %#v, want %s", tc.source, tc.inbound, result.Outcome(), tc.want)
		}
	}
}

func TestPatternFunctionsReproduceSublime(t *testing.T) {
	data, err := os.ReadFile("../testdata/fields/pattern-functions-reference.json")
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
			p, diagnostic := compileSource(tc.Source)
			if tc.Result == "error" {
				if diagnostic == nil {
					t.Fatal("compiled source Sublime fails on")
				}

				return
			}

			if diagnostic != nil {
				t.Fatal(diagnostic)
			}

			checkKind(t, p, evaluator.Evidence{}, outcomes[tc.Result])
		})
	}
}

func TestMessageCostBoundaryAndExhaustedTail(t *testing.T) {
	p := compile(t, `regex.imatch(sender.display_name, 'x')`)
	message := evidence(t, map[string]any{"sender.display_name": present("x", "from")})
	result, remaining := p.Evaluate(context.Background(), message, evaluator.MessageCostLimit)

	cost := evaluator.MessageCostLimit - remaining
	if result.Outcome().Kind() != "match" || cost <= 0 {
		t.Fatalf("calibration: %#v, cost %d", result.Outcome(), cost)
	}

	for _, tc := range []struct {
		budget, remaining int64
		want              string
	}{
		{cost, 0, "match"}, {cost - 1, -1, "evaluation_error"}, {0, 0, "evaluation_error"}, {-42, -1, "evaluation_error"},
	} {
		result, remaining := p.Evaluate(context.Background(), message, tc.budget)
		if result.Outcome().Kind() != tc.want || remaining != tc.remaining {
			t.Fatalf("budget %d: %#v, remaining %d", tc.budget, result.Outcome(), remaining)
		}

		if tc.want == "evaluation_error" && result.Outcome() != (evaluator.EvaluationError{Reason: evaluator.FailureMessageCostLimit}) {
			t.Fatalf("wrong failure: %#v", result.Outcome())
		}

		for _, source := range []string{"true", "type.inbound"} {
			tail, after := compile(t, source).Evaluate(context.Background(), evaluator.Evidence{}, remaining)
			if tail.Outcome() != (evaluator.EvaluationError{Reason: evaluator.FailureMessageCostLimit}) || after != remaining {
				t.Fatalf("tail %s: %#v, remaining %d", source, tail.Outcome(), after)
			}
		}
	}

	missing, remaining := p.Evaluate(context.Background(), evaluator.Evidence{}, 100)
	if missing.Outcome().Kind() != "incomplete" || remaining != 100 {
		t.Fatalf("missing input spent cost: %#v, %d", missing.Outcome(), remaining)
	}
}

func TestFailedCELWorkChargesMessageBudget(t *testing.T) {
	p := compile(t, `regex.imatch(sender.display_name, '.{0,512}')`)
	message := evidence(t, map[string]any{"sender.display_name": present(strings.Repeat("b", 128*1024), "from")})
	result, remaining := p.Evaluate(context.Background(), message, evaluator.MessageCostLimit)

	cost := evaluator.MessageCostLimit - remaining
	if result.Outcome() != (evaluator.EvaluationError{Reason: evaluator.FailureCostLimit}) || cost <= 100_000_000 || remaining <= 0 {
		t.Fatalf("refused work was not charged: %#v, cost %d", result.Outcome(), cost)
	}

	cheap, after := compile(t, "true").Evaluate(context.Background(), message, remaining)
	if cheap.Outcome().Kind() != "match" || after > remaining {
		t.Fatalf("phase failure stopped later rule: %#v, %d", cheap.Outcome(), after)
	}
	result, remaining = p.Evaluate(context.Background(), message, cost-1)

	tail, after := compile(t, "true").Evaluate(context.Background(), message, remaining)
	if result.Outcome() != (evaluator.EvaluationError{Reason: evaluator.FailureMessageCostLimit}) || remaining != -1 || tail.Outcome() != (evaluator.EvaluationError{Reason: evaluator.FailureMessageCostLimit}) || after != -1 {
		t.Fatalf("CEL error escaped accounting: %#v, %#v, %d, %d", result.Outcome(), tail.Outcome(), remaining, after)
	}
}

func TestEvidenceStringAndQueryByteLimits(t *testing.T) {
	for _, text := range []string{strings.Repeat("b", 256*1024), strings.Repeat("é", 128*1024)} {
		for _, extra := range []string{"", "b"} {
			data, err := json.Marshal(map[string]any{"version": 1, "fields": map[string]any{"body.html.raw": present(text+extra, "html")}})
			if err != nil {
				t.Fatal(err)
			}

			if _, err := evaluator.DecodeEvidence(data); (err == nil) != (extra == "") {
				t.Fatalf("%d bytes: %v", len(text+extra), err)
			}
		}
	}

	for _, size := range []int{16 * 1024, 16*1024 + 1} {
		for _, entry := range []map[string]any{{"key": strings.Repeat("k", size), "values": []string{"v"}}, {"key": "k", "values": []string{strings.Repeat("v", size)}}} {
			data, err := json.Marshal(map[string]any{"version": 1, "fields": map[string]any{"body.links": present([]any{map[string]any{"evidence_id": "link", "fields": map[string]any{"href_url.query_params_decoded": present([]any{entry}, "link")}}}, "body")}})
			if err != nil {
				t.Fatal(err)
			}

			if _, err := evaluator.DecodeEvidence(data); (err == nil) != (size == 16*1024) {
				t.Fatalf("query %d bytes: %v", size, err)
			}
		}
	}
}
