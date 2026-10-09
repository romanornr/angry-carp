package evaluator_test

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestMain(m *testing.M) {
	for _, manifest := range []string{"../testdata/upstream/rules.json", "../testdata/candidates/rules.json"} {
		if !fixturesPresent(manifest) {
			fmt.Fprintln(os.Stderr, `Sublime rule fixtures are missing. Run "npm run mql:rules" from the repository root.`)
			os.Exit(1)
		}
	}
	os.Exit(m.Run())
}

func fixturesPresent(manifest string) bool {
	data, err := os.ReadFile(manifest)
	if err != nil {
		return false
	}
	var entries []struct {
		File   string `json:"file"`
		Path   string `json:"path"`
		Commit string `json:"commit"`
		Blob   string `json:"blob"`
	}
	decoder := json.NewDecoder(strings.NewReader(string(data)))
	decoder.DisallowUnknownFields()

	if decoder.Decode(&entries) != nil || decoder.Decode(new(interface{})) != io.EOF || len(entries) == 0 {
		return false
	}
	hex := regexp.MustCompile(`^[0-9a-f]{40}$`)

	seen := make(map[string]bool)
	for _, entry := range entries {
		if entry.File == "" || strings.ContainsAny(entry.File, `/\:`) || !strings.HasSuffix(entry.File, ".yml") || entry.Path != "detection-rules/"+entry.File || !hex.MatchString(entry.Commit) || !hex.MatchString(entry.Blob) || seen[entry.File] {
			return false
		}
		seen[entry.File] = true

		info, err := os.Stat(filepath.Join(filepath.Dir(manifest), entry.File))
		if err != nil || !info.Mode().IsRegular() {
			return false
		}
	}

	return true
}
