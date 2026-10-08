package mql_test

import (
	"context"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/romanornr/angry-carp/mql"
)

func queryLink(id, path string, entries ...any) any {
	return map[string]any{"evidence_id": id, "fields": map[string]any{
		"href_url.path":                 present(path, id),
		"href_url.query_params_decoded": present(entries, id),
	}}
}

func TestNestedQueryPredicates(t *testing.T) {
	source := `recipients.to[0].email.domain.valid and any(body.links,
 regex.icontains(.href_url.path, '/wp-content') and
 any(flatten(values(.href_url.query_params_decoded)), . == recipients.to[0].email.email)
 and length(keys(.href_url.query_params_decoded)) <= 2)`

	entry := func(key string, values ...string) any { return map[string]any{"key": key, "values": values} }
	for _, tc := range []struct {
		name  string
		links []any
		valid bool
		want  string
	}{
		{"repeated key", []any{queryLink("yes", "/wp-content/doc", entry("x", "other", "alex@example.com"), entry("y", "z"))}, true, "match"},
		{"case sensitive", []any{queryLink("no", "/wp-content/doc", entry("x", "ALEX@example.com"))}, true, "no_match"},
		{"three keys", []any{queryLink("no", "/wp-content/doc", entry("x", "alex@example.com"), entry("y", "z"), entry("z", "z"))}, true, "no_match"},
		{"different links", []any{queryLink("path", "/wp-content/doc", entry("x", "other")), queryLink("recipient", "/news", entry("x", "alex@example.com"))}, true, "no_match"},
		{"invalid recipient domain", []any{queryLink("no", "/wp-content/doc", entry("x", "alex@example.com"))}, false, "no_match"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := compile(t, source)
			message := evidence(t, map[string]any{
				"recipients.to[0].email.email":        present("alex@example.com", "to-first"),
				"recipients.to[0].email.domain.valid": present(tc.valid, "to-first"),
				"body.links":                          present(tc.links, "body"),
			})

			var wg sync.WaitGroup
			for range 5 {
				wg.Add(1)
				go func() {
					defer wg.Done()
					result, _ := p.Evaluate(context.Background(), message, mql.MessageCostLimit)

					got := result.Outcome()
					if got.Kind() != tc.want {
						t.Errorf("got %#v, want %s", got, tc.want)
						return
					}

					if match, ok := got.(mql.Matched); ok {
						if len(match.Witnesses) != 1 || !reflect.DeepEqual(match.Witnesses[0].EvidenceIDs, []string{"yes"}) {
							t.Errorf("witnesses: %#v", match.Witnesses)
						}
					}
				}()
			}
			wg.Wait()
		})
	}
}

func TestCollectionNullAndRequirements(t *testing.T) {
	for _, tc := range []struct {
		state any
		want  string
	}{
		{present([]any{}, "body"), "match"},
		{map[string]any{"state": "absent", "evidence_ids": []string{"body"}}, "match"},
		{map[string]any{"state": "unavailable", "reason": "parse_failed"}, "incomplete"},
	} {
		result, _ := compile(t, `length(body.links) == 0`).Evaluate(context.Background(), evidence(t, map[string]any{"body.links": tc.state}), mql.MessageCostLimit)

		got := result.Outcome()
		if got.Kind() != tc.want {
			t.Fatalf("got %#v, want %s", got, tc.want)
		}
	}

	p := compile(t, `true or any(body.links, any(keys(.href_url.query_params_decoded), strings.icontains(., recipients.to[0].email.email)))`)
	if !reflect.DeepEqual(p.Requirements().Fields, []string{"body.links", "body.links[].href_url.query_params_decoded", "recipients.to[0].email.email"}) {
		t.Fatalf("requirements: %#v", p.Requirements())
	}
	result, _ := p.Evaluate(context.Background(), mql.Evidence{}, mql.MessageCostLimit)

	got := result.Outcome()
	if got.Kind() != "incomplete" {
		t.Fatalf("dead branch lost prerequisites: %#v", got)
	}
}

func TestQueryMapAbsenceAndKeyCount(t *testing.T) {
	for _, tc := range []struct {
		query        any
		source, want string
	}{
		{present([]any{map[string]any{"key": "x", "values": []string{"one", "two"}}, map[string]any{"key": "y", "values": []string{"three"}}}, "link"), `length(keys(.href_url.query_params_decoded)) == 2`, "match"},
		{present([]any{map[string]any{"key": "x", "values": []string{"one", "two"}}, map[string]any{"key": "y", "values": []string{"three"}}}, "link"), `length(flatten(values(.href_url.query_params_decoded))) == 3`, "match"},
		{map[string]any{"state": "absent", "evidence_ids": []string{"link"}}, `length(keys(.href_url.query_params_decoded)) == 0`, "match"},
		{map[string]any{"state": "unavailable", "reason": "parse_failed"}, `length(keys(.href_url.query_params_decoded)) == 0`, "incomplete"},
	} {
		message := evidence(t, map[string]any{"body.links": present([]any{map[string]any{"evidence_id": "link", "fields": map[string]any{"href_url.query_params_decoded": tc.query}}}, "body")})
		result, _ := compile(t, `any(body.links, `+tc.source+`)`).Evaluate(context.Background(), message, mql.MessageCostLimit)

		got := result.Outcome()
		if got.Kind() != tc.want {
			t.Fatalf("%s: got %#v, want %s", tc.source, got, tc.want)
		}
	}
}

func TestNestedCollectionCostLimit(t *testing.T) {
	entries := make([]any, 128)
	for i := range entries {
		entries[i] = queryLink("link"+strconv.Itoa(i), "/wp-content", map[string]any{"key": "x", "values": slices.Repeat([]string{strings.Repeat("a", 1024)}, 2)})
	}
	message := evidence(t, map[string]any{"body.links": present(entries, "body")})
	p := compile(t, `any(body.links, any(flatten(values(.href_url.query_params_decoded)), strings.icontains(., '`+strings.Repeat("missing-", 75)+`')))`)
	result, _ := p.Evaluate(context.Background(), message, mql.MessageCostLimit)

	got := result.Outcome()
	if got.Kind() != "evaluation_error" {
		t.Fatalf("nested work escaped budget: %#v", got)
	}
}

func TestRejectUnsupportedCollectionExpressions(t *testing.T) {
	for _, source := range []string{
		`recipients.to[1].email.domain.valid`,
		`recipients.to[0].email.email <= 'x'`,
		`recipients.to[0].email.email <= null`,
		`null <= true`,
		`any(body.links, null == .href_url.query_params_decoded)`,
		`any(body.links, .href_url.query_params_decoded is null)`,
		`length(sender.display_name) == 2`,
		`any(body.links, any(keys(.href_url.query_params_decoded), .href_url.path == 'x'))`,
		`any(body.links, any(body.links, true))`,
		`any(body.links, flatten(keys(.href_url.query_params_decoded)))`,
		`9223372036854775808 <= 2`,
	} {
		p, err := mql.Compile(mql.Rule{ID: "test", Name: "test", Revision: "test", Path: "test.yml", Source: source})
		if p != nil || err == nil || err.Code == "compiler_error" {
			t.Fatalf("%s: program=%v diagnostic=%v", source, p, err)
		}
	}
}
