package evaluator_test

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/romanornr/angry-carp/mql/evaluator"
)

func TestRegexSubstringMatching(t *testing.T) {
	checkExpressions(t, []expressionCase{
		{`regex.icontains('/prefix/WP-content/document', '/wp-(admin|content)')`, "match"},
		{`regex.imatch('/prefix/WP-content/document', '/wp-(admin|content)')`, "no_match"},
		{`regex.icontains('/wp-news/document', '/wp-(admin|content)')`, "no_match"},
		{`regex.icontains("a\nB", 'a.b')`, "match"},
		{`regex.icontains("a\nb", '^b')`, "no_match"},
		{`regex.icontains(null, 'x')`, "null"},
		{`regex.icontains('abc', '')`, "match"},
	})
}

const domainSubstring = `strings.icontains(sender.display_name, sender.email.domain.domain)`

func TestDynamicSubstringSemantics(t *testing.T) {
	for _, tc := range []struct{ source, text, pattern, want string }{
		{domainSubstring, "Invoice for EXAMPLE.com", "example.COM", "match"},
		{domainSubstring, "Invoice for example.org", "example.com", "no_match"},
		{domainSubstring, "abc", "[a-z]+", "no_match"},
		{domainSubstring, "literal [A-Z]+ here", "[a-z]+", "match"},
		{domainSubstring, "KſÉ", "ksé", "match"},
		{domainSubstring, "", "", "match"},
		{`strings.icontains(sender.display_name, null, sender.email.domain.domain, 'other')`, "OTHER", "missing", "match"},
		{`strings.icontains(sender.display_name, null, sender.email.domain.domain, 'other')`, "unrelated", "missing", "null"},
		{`strings.icontains(null, sender.email.domain.domain)`, "unused", "x", "null"},
	} {
		t.Run(tc.source+"/"+tc.text, func(t *testing.T) {
			fields := map[string]any{
				"sender.display_name":        present(tc.text, "from-name"),
				"sender.email.domain.domain": present(tc.pattern, "from-domain"),
			}
			checkKind(t, compile(t, tc.source), evidence(t, fields), tc.want)
		})
	}
}

func TestDynamicSubstringAvailability(t *testing.T) {
	absent := map[string]any{"state": "absent", "evidence_ids": []string{"from"}}
	for _, tc := range []struct {
		source        string
		text, pattern any
		want          string
	}{
		{domainSubstring, present("x", "from"), absent, "null"},
		{domainSubstring, absent, present("x", "from"), "null"},
		{`strings.icontains(sender.display_name, sender.email.domain.domain, 'x')`, present("x", "from"), absent, "match"},
		{`strings.icontains(sender.display_name, sender.email.domain.domain, 'z')`, present("x", "from"), absent, "null"},
		{`true or strings.icontains(sender.display_name, sender.email.domain.domain)`, present("x", "from"), map[string]any{"state": "unavailable", "reason": "parse_failed"}, "incomplete"},
	} {
		fields := map[string]any{"sender.display_name": tc.text, "sender.email.domain.domain": tc.pattern}
		checkKind(t, compile(t, tc.source), evidence(t, fields), tc.want)
	}
	p := compile(t, `strings.icontains(null, sender.email.domain.domain)`)

	got := checkKind(t, p, evaluator.Evidence{}, "incomplete")
	if !reflect.DeepEqual(got, evaluator.Incomplete{Missing: []evaluator.MissingField{{Field: "sender.email.domain.domain", Reason: "not_supplied"}}}) {
		t.Fatalf("lost null-source dependency: %#v", got)
	}
}

func TestDynamicSubstringWitnessAndConcurrentReuse(t *testing.T) {
	p := compile(t, `any(body.links, regex.icontains(.href_url.path, '/wp-content') and strings.icontains(.href_url.url, sender.display_name))`)
	if !reflect.DeepEqual(p.Requirements(), evaluator.Requirements{
		Fields:    []string{"body.links", "body.links[].href_url.path", "body.links[].href_url.url", "sender.display_name"},
		Functions: []string{"any", "regex.icontains", "strings.icontains"},
	}) {
		t.Fatalf("requirements: %#v", p.Requirements())
	}
	message := evidence(t, map[string]any{
		"sender.display_name": present("alex@example.com", "recipient-cue"),
		"body.links": present([]any{
			link("match", "example.org", "/WP-content/document", "https://example.org/WP-content/document#ALEX@example.com"),
			link("wrong-path", "example.org", "/news", "https://example.org/news#alex@example.com"),
			link("wrong-recipient", "example.org", "/wp-content/doc", "https://example.org/wp-content/doc#someone@example.com"),
		}, "body"),
	})

	concurrently(20, func() {
		checkLink(t, p, message, "match", "match")
	})
}

func TestSubstringLimitsAndInvalidArguments(t *testing.T) {
	checkUnsupported(t, []string{
		`regex.icontains(null, '[')`, `true or regex.icontains('x', '[')`,
		`regex.icontains('x', sender.display_name)`,
		`strings.icontains('x', sender.display_name, true)`,
		`strings.icontains(null, unknown.field)`,
		`strings.icontains('x', sender.display_name, '` + strings.Repeat("a", 1025) + `')`,
		`regex.icontains('x', '` + strings.Repeat("a", 1025) + `')`,
		`strings.icontains('x', sender.display_name` + strings.Repeat(", 'x'", 32) + `)`,
		strings.Repeat(`strings.icontains('x', sender.display_name) and `, 64) + `strings.icontains('x', sender.display_name)`,
	})

	for _, tc := range []struct{ source, text, pattern, want string }{
		{domainSubstring, "x", strings.Repeat("a", 1024), "no_match"},
		{domainSubstring, "x", strings.Repeat("a", 1025), "evaluation_error"},
		{`strings.icontains(sender.display_name, sender.email.domain.domain, 'x')`, "y", strings.Repeat("a", 1025), "evaluation_error"},
		{`strings.icontains(sender.display_name, 'x', sender.email.domain.domain)`, "y", strings.Repeat("a", 1025), "evaluation_error"},
		// A matching needle decides the result, so an oversized one no longer matters.
		{`strings.icontains(sender.display_name, sender.email.domain.domain, 'x')`, "x", strings.Repeat("a", 1025), "match"},
		{`strings.icontains(sender.display_name, 'x', sender.email.domain.domain)`, "x", strings.Repeat("a", 1025), "match"},
		{domainSubstring, strings.Repeat("x", 128*1024), strings.Repeat("a", 1024), "evaluation_error"},
		// Each search fits the budget alone, and three of them do not.
		{`strings.icontains(sender.display_name, sender.email.domain.domain, sender.email.domain.domain, sender.email.domain.domain)`, strings.Repeat("x", 128*1024), strings.Repeat("a", 300), "evaluation_error"},
	} {
		fields := map[string]any{
			"sender.display_name": present(tc.text, "from"), "sender.email.domain.domain": present(tc.pattern, "from"),
		}
		checkKind(t, compile(t, tc.source), evidence(t, fields), tc.want)
	}
}

func TestDynamicSubstringNeedleFromCurrentLink(t *testing.T) {
	p := compile(t, `any(body.links, strings.icontains(sender.display_name, .href_url.domain.domain))`)
	fields := map[string]any{
		"sender.display_name": present("Notice for EXAMPLE.org", "from"),
		"body.links": present([]any{
			link("matched", "example.org", "/", "https://example.org/"),
			link("other", "unrelated.test", "/", "https://unrelated.test/"),
		}, "body"),
	}
	checkLink(t, p, evidence(t, fields), "match", "matched")
	fields["sender.display_name"] = present("ordinary notice", "from")

	checkKind(t, p, evidence(t, fields), "no_match")
}

func TestCompleteStorageDeliveryCandidate(t *testing.T) {
	p := fixtureProgram(t, "candidates", "link_storage_google_lis.yml")

	for _, tc := range []struct {
		host, path string
		inbound    bool
		want       string
	}{
		{"storage.googleapis.com", "/bucket/ls", true, "match"},
		{"storage.googleapis.com", "/bucket/lis", true, "match"},
		{"storage.googleapis.com", "/bucket/LIS", true, "match"},
		{"storage.googleapis.com", "/bucket/list", true, "no_match"},
		{"storage.googleapis.com", "/bucket/lis/more", true, "no_match"},
		{"storage.googleapis.com", "/bucket/sub/lis", true, "no_match"},
		{"example.org", "/bucket/lis", true, "no_match"},
		{"storage.googleapis.com", "/bucket/lis", false, "no_match"},
	} {
		t.Run(fmt.Sprintf("%s%s/inbound=%t", tc.host, tc.path, tc.inbound), func(t *testing.T) {
			message := evidence(t, map[string]any{
				"type.inbound": present(tc.inbound, "direction"),
				"body.links":   present([]any{link("candidate", tc.host, tc.path, "https://"+tc.host+tc.path)}, "body"),
			})
			checkLink(t, p, message, tc.want, "candidate")
		})
	}
}
