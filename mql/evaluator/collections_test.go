package evaluator_test

import (
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/romanornr/angry-carp/mql/evaluator"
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

			concurrently(5, func() {
				checkLink(t, p, message, tc.want, "yes")
			})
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
		message := evidence(t, map[string]any{"body.links": tc.state})
		checkKind(t, compile(t, "length(body.links) == 0"), message, tc.want)
	}

	p := compile(t, `true or any(body.links, any(keys(.href_url.query_params_decoded), strings.icontains(., recipients.to[0].email.email)))`)
	if !reflect.DeepEqual(p.Requirements().Fields, []string{"body.links", "body.links[].href_url.query_params_decoded", "recipients.to[0].email.email"}) {
		t.Fatalf("requirements: %#v", p.Requirements())
	}
	checkKind(t, p, evaluator.Evidence{}, "incomplete")
}

func TestQueryMapAbsenceAndKeyCount(t *testing.T) {
	query := present([]any{map[string]any{"key": "x", "values": []string{"one", "two"}}, map[string]any{"key": "y", "values": []string{"three"}}}, "link")

	for _, tc := range []struct {
		query        any
		source, want string
	}{
		{query, `length(keys(.href_url.query_params_decoded)) == 2`, "match"},
		{query, `length(flatten(values(.href_url.query_params_decoded))) == 3`, "match"},
		{map[string]any{"state": "absent", "evidence_ids": []string{"link"}}, `length(keys(.href_url.query_params_decoded)) == 0`, "match"},
		{map[string]any{"state": "unavailable", "reason": "parse_failed"}, `length(keys(.href_url.query_params_decoded)) == 0`, "incomplete"},
	} {
		message := evidence(t, map[string]any{"body.links": present([]any{map[string]any{"evidence_id": "link", "fields": map[string]any{"href_url.query_params_decoded": tc.query}}}, "body")})
		checkKind(t, compile(t, "any(body.links, "+tc.source+")"), message, tc.want)
	}
}

func TestNestedCollectionCostLimit(t *testing.T) {
	entries := make([]any, 128)
	for i := range entries {
		entries[i] = queryLink("link"+strconv.Itoa(i), "/wp-content", map[string]any{"key": "x", "values": slices.Repeat([]string{strings.Repeat("a", 1024)}, 2)})
	}
	message := evidence(t, map[string]any{"body.links": present(entries, "body")})
	p := compile(t, `any(body.links, any(flatten(values(.href_url.query_params_decoded)), strings.icontains(., '`+strings.Repeat("missing-", 75)+`')))`)
	checkKind(t, p, message, "evaluation_error")
}

func TestRejectUnsupportedCollectionExpressions(t *testing.T) {
	checkUnsupported(t, []string{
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
	})
}
