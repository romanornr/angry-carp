package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestCLIImportsAndEvaluatesOriginalRules(t *testing.T) {
	input := `{"version":1,"fields":{
		"type.inbound":{"state":"present","value":true,"evidence_ids":["acquisition"]},
		"sender.display_name":{"state":"present","value":"PersonCC:","evidence_ids":["from"]},
		"sender.email.domain.root_domain":{"state":"present","value":"example.org","evidence_ids":["from"]},
		"body.links":{"state":"present","value":[],"evidence_ids":["body"]}
	}}`
	var output bytes.Buffer

	err := run(context.Background(), []string{"evaluate", "--rules", "../../testdata/upstream", "--revision", "1f95e6d8e2f3153707b451812502741acbb4fe9b"}, io.NopCloser(strings.NewReader(input)), &output)
	if err != nil {
		t.Fatal(err)
	}

	var decoded struct {
		Supported   []json.RawMessage `json:"supported"`
		Unsupported []json.RawMessage `json:"unsupported"`
		Results     []struct {
			RuleID string `json:"rule_id"`
			Kind   string `json:"kind"`
		} `json:"results"`
	}
	if err := json.Unmarshal(output.Bytes(), &decoded); err != nil {
		t.Fatal(err)
	}

	if len(decoded.Supported) != 6 || len(decoded.Unsupported) != 0 || len(decoded.Results) != 6 {
		t.Fatalf("%s", output.String())
	}

	for _, result := range decoded.Results {
		want := "no_match"
		if result.RuleID == "c656f255-8929-5c8f-a3ee-00193a1c1fb7" {
			want = "match"
		}

		if result.Kind != want {
			t.Fatalf("%s: got %s want %s", result.RuleID, result.Kind, want)
		}
	}
}

func TestCLIReportsUnsupportedWithoutMessageGaps(t *testing.T) {
	directory := t.TempDir()

	files := map[string]string{
		"supported.yml":   "type: rule\nid: good\nname: Good\nsource: 'true'\n",
		"unsupported.yml": "type: rule\nid: unsupported\nname: Unsupported\nsource: 'profile.by_sender().solicited'\n",
		"exclusion.yml":   "type: exclusion\nid: exclusion\nname: Exclusion\nsource: 'true'\n",
	}
	for name, data := range files {
		if err := os.WriteFile(filepath.Join(directory, name), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	var output bytes.Buffer

	err := run(context.Background(), []string{"evaluate", "--rules", directory, "--revision", "local"}, io.NopCloser(strings.NewReader(`{"version":1,"fields":{}}`)), &output)
	if err != nil {
		t.Fatal(err)
	}

	var decoded struct {
		Supported   []json.RawMessage `json:"supported"`
		Unsupported []rejected        `json:"unsupported"`
		Results     []struct {
			Kind string `json:"kind"`
		} `json:"results"`
	}
	if err := json.Unmarshal(output.Bytes(), &decoded); err != nil {
		t.Fatal(err)
	}

	if len(decoded.Supported) != 1 || len(decoded.Unsupported) != 2 || len(decoded.Results) != 1 || decoded.Results[0].Kind != "match" {
		t.Fatalf("%s", output.String())
	}

	if decoded.Unsupported[0].Diagnostic.Code != "invalid_rule_document" || decoded.Unsupported[1].Diagnostic.Code != "unsupported_syntax" {
		t.Fatalf("%s", output.String())
	}
}

func TestCLIRejectsBadInputAndDuplicateIDs(t *testing.T) {
	var output bytes.Buffer
	if err := run(context.Background(), []string{"evaluate", "--rules", "../../testdata/upstream", "--revision", "local"}, io.NopCloser(strings.NewReader(`{"version":2,"fields":{}}`)), &output); err == nil || output.Len() != 0 {
		t.Fatalf("err=%v output=%s", err, output.String())
	}

	directory := t.TempDir()
	for _, name := range []string{"a.yml", "b.yml"} {
		if err := os.WriteFile(filepath.Join(directory, name), []byte("type: rule\nid: duplicate\nname: Duplicate\nsource: 'true'\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}

	if err := run(context.Background(), []string{"import", "--rules", directory, "--revision", "local"}, io.NopCloser(strings.NewReader("")), &output); err == nil || !strings.Contains(err.Error(), "duplicate supported rule ID") {
		t.Fatalf("%v", err)
	}
}

func TestCLICancellationClosesBlockedInput(t *testing.T) {
	reader, writer := io.Pipe()
	defer writer.Close()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- run(ctx, []string{"evaluate", "--rules", "../../testdata/upstream", "--revision", "local"}, reader, io.Discard)
	}()
	cancel()

	select {
	case err := <-done:
		if err == nil {
			t.Fatal("cancelled evaluation succeeded")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("cancelled input read remained blocked")
	}
}

func TestCLIInterruptWithOpenStdin(t *testing.T) {
	if os.Getenv("MQL_ENGINE_TEST_PROCESS") == "1" {
		os.Args = []string{"mql-engine", "evaluate", "--rules", "../../testdata/upstream", "--revision", "local"}
		main()

		return
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestCLIInterruptWithOpenStdin$")
	cmd.Env = append(os.Environ(), "MQL_ENGINE_TEST_PROCESS=1")

	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer stdin.Close()

	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill()
	time.Sleep(200 * time.Millisecond)

	if err := cmd.Process.Signal(os.Interrupt); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()

	select {
	case err := <-done:
		if err == nil {
			t.Fatal("interrupted process succeeded")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("SIGINT did not interrupt stdin acquisition")
	}
}

func TestImportRetainsOriginalSource(t *testing.T) {
	directory := t.TempDir()

	source := "false   "
	if err := os.WriteFile(filepath.Join(directory, "rule.yml"), []byte("type: rule\nid: test\nname: Test\nsource: '"+source+"'\n"), 0600); err != nil {
		t.Fatal(err)
	}

	var output bytes.Buffer
	if err := run(context.Background(), []string{"import", "--rules", directory, "--revision", "local"}, io.NopCloser(strings.NewReader("")), &output); err != nil {
		t.Fatal(err)
	}

	var decoded struct {
		Supported []struct {
			Rule struct {
				Source string `json:"source"`
			} `json:"rule"`
		} `json:"supported"`
	}
	if err := json.Unmarshal(output.Bytes(), &decoded); err != nil {
		t.Fatal(err)
	}

	if len(decoded.Supported) != 1 || decoded.Supported[0].Rule.Source != source {
		t.Fatalf("original source missing or changed: %s", output.String())
	}
}

func TestCoverageReportsGapsCompletionsAndUnreadableDocuments(t *testing.T) {
	directory := t.TempDir()

	rules := map[string]string{
		"supported.yml":  "type: rule\nid: a\nname: A\nsource: 'type.inbound and any(body.links, regex.icontains(.href_url.path, \"/wp-content\"))'\n",
		"comparison.yml": "type: rule\nid: b\nname: B\nsource: 'type.inbound and length(body.links) > 2'\n",
		"field.yml":      "type: rule\nid: c\nname: C\nsource: 'strings.icontains(body.current_thread.text, \"invoice\")'\n",
		"hosted.yml":     "type: rule\nid: d\nname: D\nsource: 'any(ml.nlu_classifier(body.current_thread.text).intents, .name == \"cred_theft\")'\n",
		"invalid.yml":    "type: rule\nsource: [unclosed\n",
	}
	for name, data := range rules {
		if err := os.WriteFile(filepath.Join(directory, name), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}

	var output bytes.Buffer
	if err := run(context.Background(), []string{"coverage", "--rules", directory, "--revision", "local"}, io.NopCloser(strings.NewReader("")), &output); err != nil {
		t.Fatal(err)
	}

	var got coverageReport
	if err := json.Unmarshal(output.Bytes(), &got); err != nil {
		t.Fatal(err)
	}

	summary := got.Summary
	if summary.Rules != 5 || summary.ScanUnavailable != 1 || summary.NoCapabilitiesDetected != 3 {
		t.Fatalf("counts: %#v", summary)
	}

	if !reflect.DeepEqual(summary.CompletedBy, map[string]int{"construct:comparison": 1, "field:body.current_thread.text": 1}) {
		t.Fatalf("completed by: %#v", summary.CompletedBy)
	}

	if summary.PredictionMisses != (predictionMiss{}) {
		t.Fatalf("prediction misses: %#v", summary.PredictionMisses)
	}

	if summary.Capabilities["model_inference"] != 1 {
		t.Fatalf("capabilities: %#v", summary.Capabilities)
	}
}

func TestCLIMessageCostExhaustion(t *testing.T) {
	directory := t.TempDir()

	for i := range 12 {
		source := "regex.icontains(body.html.raw, 'x[a-z]{0,700}y')"
		if i == 11 {
			source = "true"
		}
		name := fmt.Sprintf("%02d", i+1)

		data := fmt.Sprintf("type: rule\nid: rule-%s\nname: Rule %s\nsource: %q\n", name, name, source)
		if err := os.WriteFile(filepath.Join(directory, name+".yml"), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	input := `{"version":1,"fields":{"body.html.raw":{"state":"present","value":"` + strings.Repeat("b", 64*1024) + `","evidence_ids":["html"]}}}`

	var output bytes.Buffer
	if err := run(context.Background(), []string{"evaluate", "--rules", directory, "--revision", "local"}, io.NopCloser(strings.NewReader(input)), &output); err != nil {
		t.Fatal(err)
	}

	var got struct {
		Version   string     `json:"engine_version"`
		Supported []imported `json:"supported"`
		Results   []struct {
			Kind    string
			Details struct{ Reason string }
		}
	}
	if err := json.Unmarshal(output.Bytes(), &got); err != nil {
		t.Fatal(err)
	}

	if got.Version != "mql-subset-3" || len(got.Supported) != 12 || len(got.Results) != 12 {
		t.Fatalf("%s", output.String())
	}

	for i, result := range got.Results {
		if i < 10 && result.Kind != "no_match" || i >= 10 && (result.Kind != "evaluation_error" || result.Details.Reason != "message_cost_limit") {
			t.Fatalf("result %d: %#v", i+1, result)
		}
	}
}
