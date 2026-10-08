package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/romanornr/angry-carp/mql"
	"github.com/romanornr/angry-carp/mql/evaluator"
)

func compile(t *testing.T, source string) *evaluator.Program {
	t.Helper()

	condition, diagnostic := mql.ParseCondition(source)
	if diagnostic != nil {
		t.Fatal(diagnostic)
	}

	program, diagnostic := evaluator.Compile(mql.Rule{ID: "test", Name: "test", Source: source, Revision: "test", Path: "test.yml", Condition: condition})
	if diagnostic != nil {
		t.Fatal(diagnostic)
	}

	return program
}

func scan(t *testing.T, source string) needs {
	t.Helper()

	needs, err := scanNeeds(source)
	if err != nil {
		t.Fatal(err)
	}

	return needs
}

func TestScanNeedsReadsRulesTheGrammarRejects(t *testing.T) {
	source := `type.inbound
and length(attachments) > 0
and sender.email.domain.root_domain in $free_email_providers
and any(ml.nlu_classifier(body.current_thread.text).intents, .name == "cred_theft")
and profile.by_sender().prevalence != "common"
and any(attachments, any(file.explode(.), .scan.url.urls != null))
and subject.subject =~ "invoice"
// a comment mentioning ml.logo_detect() and a > sign is ignored
and strings.icontains(subject.subject, '$not_a_list')`

	got := scan(t, source)

	want := needs{
		Functions:    []string{"any", "file.explode", "length", "ml.nlu_classifier", "profile.by_sender", "strings.icontains"},
		Fields:       []string{".intents", ".name", ".prevalence", ".scan.url.urls", "attachments", "body.current_thread.text", "sender.email.domain.root_domain", "subject.subject", "type.inbound"},
		Lists:        []string{"free_email_providers"},
		Constructs:   []string{"case_insensitive_equality", "comparison"},
		Unreadable:   []string{"$", "=~", ">"},
		Capabilities: []string{"attachments", "file_processing", "model_inference", "named_lists", "profile_data"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %#v\nwant %#v", got, want)
	}
}

func TestScanNeedsNamesConstructsFromSkippedText(t *testing.T) {
	got := scan(t, `2 of (length(body.links) >= 3, subject.subject in~ ("a", "b"), length(body.links) + 1 == 4)`)
	if !reflect.DeepEqual(got.Constructs, []string{"arithmetic", "case_insensitive_in", "comparison", "quorum_of"}) {
		t.Fatalf("constructs: %#v", got.Constructs)
	}

	if slices := got.Functions; !reflect.DeepEqual(slices, []string{"length"}) {
		t.Fatalf("quorum of must not count as a function: %#v", slices)
	}

	if !reflect.DeepEqual(got.Unreadable, []string{"+", ">=", "~"}) {
		t.Fatalf("unreadable: %#v", got.Unreadable)
	}
}

func TestScanNeedsKeepsAttachmentPathsExact(t *testing.T) {
	got := scan(t, `length(attachments_custom) == 1 and any(attachments.x, true)`)
	if !reflect.DeepEqual(got.Capabilities, []string{"attachments"}) || !reflect.DeepEqual(got.Fields, []string{"attachments.x", "attachments_custom"}) {
		t.Fatalf("got %#v", got)
	}
}

func TestGapsTellWholeListFromIndexedField(t *testing.T) {
	got := gaps(scan(t, `length(recipients.to) == 1 and recipients.to[0].email.email == "me@aol.com" and recipients.to[1].email.email == "x"`))

	want := []gap{{Kind: gapField, Name: "recipients.to"}, {Kind: gapField, Name: "recipients.to[1].email.email"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %#v", got)
	}
}

func TestScanNeedsOfSupportedRuleNeedsNothingExtra(t *testing.T) {
	t.Run("empty needs encode as arrays", func(t *testing.T) {
		data, err := json.Marshal(scan(t, "true"))
		if err != nil {
			t.Fatal(err)
		}

		if string(data) != `{"functions":[],"fields":[],"lists":[],"constructs":[],"unreadable":[],"capabilities":[]}` {
			t.Fatalf("empty needs: %s", data)
		}
	})

	got := scan(t, `type.inbound and any(body.links, regex.icontains(.href_url.path, '/wp-content'))`)
	if len(got.Unreadable) != 0 || len(got.Capabilities) != 0 || len(got.Constructs) != 0 || !reflect.DeepEqual(got.Functions, []string{"any", "regex.icontains"}) {
		t.Fatalf("got %#v", got)
	}
}

func TestScanNeedsCountsCharactersNotBytes(t *testing.T) {
	got := scan(t, `subject.subject == "é" and sender.email.domain.domain in $suspicious_tlds and subject.subject ≈ "x"`)
	if !reflect.DeepEqual(got.Lists, []string{"suspicious_tlds"}) || !reflect.DeepEqual(got.Unreadable, []string{"$", "≈"}) {
		t.Fatalf("got %#v", got)
	}
}

func TestScanRefusesWhatItCannotRead(t *testing.T) {
	t.Run("scalar YAML keeps document type name", func(t *testing.T) {
		_, diagnostic := mql.ParseRule([]byte("scalar\n"), "test", "test.yml")
		if diagnostic == nil || diagnostic.Code != "invalid_rule_document" || !strings.Contains(diagnostic.Message, "mql.ruleDocument") {
			t.Fatalf("scalar YAML diagnostic: %#v", diagnostic)
		}
	})

	t.Run("decode failure retains digest", func(t *testing.T) {
		data := []byte("source: [unclosed")
		rule, diagnostic := mql.ParseRule(data, "test", "test.yml")

		digest := sha256.Sum256(data)
		if diagnostic == nil || diagnostic.Code != "invalid_rule_document" || rule.Digest != hex.EncodeToString(digest[:]) {
			t.Fatalf("decode failure: digest=%s diagnostic=%#v", rule.Digest, diagnostic)
		}
	})

	if _, err := scanNeeds(strings.Repeat("a", mql.MaxRuleBytes+1)); err == nil {
		t.Fatal("oversized source scanned")
	}

	for name, document := range map[string]string{
		"invalid YAML":   "source: [unclosed",
		"no source":      "type: rule\nid: x\nname: X\n",
		"two documents":  "type: rule\nsource: 'true'\n---\ntype: rule\nsource: 'true'\n",
		"exclusion only": "type: exclusion\nsource: 'true'\n",
	} {
		if _, err := scanYAMLNeeds([]byte(document)); err == nil {
			t.Fatalf("%s: scanned as if readable", name)
		}
	}
}

// Guards the support table used for coverage predictions against claiming what does not compile.
func TestSupportedFunctionsCompile(t *testing.T) {
	for _, source := range []string{
		`any(body.links, .href_url.path == "x")`,
		`length(body.links) == 1`,
		`any(body.links, any(keys(.href_url.query_params_decoded), . == "a"))`,
		`any(body.links, any(flatten(values(.href_url.query_params_decoded)), . == "a"))`,
		`any(strings.scan_base64(sender.display_name), . == "a")`,
		`strings.contains(sender.display_name, "a")`,
		`strings.icontains(sender.display_name, "a")`,
		`strings.ends_with(sender.display_name, "a")`,
		`regex.imatch(sender.display_name, "a")`,
		`regex.icontains(sender.display_name, "a")`,
		`regex.contains(sender.display_name, "a")`,
		`strings.iends_with(sender.display_name, "a")`,
		`strings.ilike(sender.display_name, "a*")`,
	} {
		compile(t, source)

		for _, gap := range gaps(scan(t, source)) {
			t.Fatalf("%s: supported source predicted gap %s", source, gap)
		}
	}
}

func TestGapsNameEachMissingFeature(t *testing.T) {
	got := gaps(scan(t, `2 of (subject.base =~ "x", sender.email.domain.root_domain in $org_domains, ml.nlu_classifier(body.current_thread.text).intents == 1)`))
	want := []string{"capability:model_inference", "capability:named_lists", "construct:case_insensitive_equality", "construct:named_list", "construct:quorum_of",
		"field:.intents", "field:body.current_thread.text", "function:ml.nlu_classifier"}

	labels := []string{}
	for _, gap := range got {
		labels = append(labels, gap.String())
	}

	if !reflect.DeepEqual(labels, want) {
		t.Fatalf("got  %#v\nwant %#v", labels, want)
	}
}
