package mql_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"
)

var fixtureFolders = []string{"fields/rules", "upstream", "wordpress", "candidates"}

func TestSublimeRuleFixtures(t *testing.T) {
	if err := verifyFixtures(os.DirFS("testdata")); err != nil {
		t.Fatalf("%v. Inspect changed or extra files and move them aside. Run \"npm run mql:rules\" from the repository root to create missing copies.", err)
	}
}

func verifyFixtures(files fs.FS) error {
	expected := make(map[string]string)
	objectID := regexp.MustCompile(`^[0-9a-f]{40}$`)
	basename := regexp.MustCompile(`^[^/\\:\x00]+\.yml$`)

	for _, folder := range fixtureFolders {
		manifest := path.Join(folder, "rules.json")

		data, err := fs.ReadFile(files, manifest)
		if err != nil {
			return err
		}

		var entries []struct {
			File   string `json:"file"`
			Path   string `json:"path"`
			Commit string `json:"commit"`
			Blob   string `json:"blob"`
			SHA256 string `json:"sha256"`
		}
		decoder := json.NewDecoder(bytes.NewReader(data))
		decoder.DisallowUnknownFields()

		if decoder.Decode(&entries) != nil || decoder.Decode(new(any)) != io.EOF || len(entries) == 0 {
			return fmt.Errorf("invalid manifest %s", manifest)
		}

		for _, entry := range entries {
			name := path.Join(folder, entry.File)

			if _, duplicate := expected[name]; duplicate || !basename.MatchString(entry.File) || entry.Path != "detection-rules/"+entry.File {
				return fmt.Errorf("invalid or duplicate path %q in %s", entry.File, manifest)
			}

			if !objectID.MatchString(entry.Commit) || !objectID.MatchString(entry.Blob) {
				return fmt.Errorf("invalid Git object ID for %s", name)
			}
			expected[name] = entry.SHA256
		}
	}

	err := fs.WalkDir(files, ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}

		if !strings.HasSuffix(name, ".yml") && !strings.HasSuffix(name, ".yaml") {
			return nil
		}

		digest, listed := expected[name]
		if !listed || !entry.Type().IsRegular() {
			return fmt.Errorf("unlisted or nonregular rule %s", name)
		}

		data, err := fs.ReadFile(files, name)
		if err != nil {
			return err
		}

		if fmt.Sprintf("%x", sha256.Sum256(data)) != digest {
			return fmt.Errorf("SHA-256 mismatch for %s", name)
		}
		delete(expected, name)

		return nil
	})
	if err != nil {
		return err
	}

	for name := range expected {
		return fmt.Errorf("missing rule %s", name)
	}

	return nil
}

func TestFixtureChanges(t *testing.T) {
	const manifest = `[{"file":"a.yml","path":"detection-rules/a.yml","commit":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","blob":"ce013625030ba8dba906f756967f9e9ca394464a","sha256":"5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03"}]`
	files := fstest.MapFS{}

	for _, folder := range fixtureFolders {
		files[folder+"/rules.json"] = &fstest.MapFile{Data: []byte(manifest)}
		files[folder+"/a.yml"] = &fstest.MapFile{Data: []byte("hello\n")}
	}

	if err := verifyFixtures(files); err != nil {
		t.Fatal(err)
	}

	for _, folder := range fixtureFolders {
		for _, test := range []struct {
			want   string
			mutate func(fstest.MapFS)
		}{
			{"SHA-256 mismatch", func(f fstest.MapFS) { f[folder+"/a.yml"] = &fstest.MapFile{Data: []byte("hello!")} }},
			{"unlisted", func(f fstest.MapFS) { f[folder+"/extra.yml"] = &fstest.MapFile{} }},
			{"missing rule", func(f fstest.MapFS) { delete(f, folder+"/a.yml") }},
		} {
			t.Run(folder+"/"+test.want, func(t *testing.T) {
				fixture := maps.Clone(files)
				test.mutate(fixture)

				if err := verifyFixtures(fixture); err == nil || !strings.Contains(err.Error(), test.want) {
					t.Fatalf("want %q, got %v", test.want, err)
				}
			})
		}
	}
}
