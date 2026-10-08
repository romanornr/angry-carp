package main

import (
	"context"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/romanornr/angry-carp/mql"
)

const maxRuleDocuments = 2048

// walkRuleDocuments hands every .yml or .yaml rule under directory to visit, in deterministic path order.
// It owns acquisition limits for all commands, so no command can read rules by looser rules.
func walkRuleDocuments(ctx context.Context, directory string, visit func(relative string, data []byte) error) error {
	files := 0

	err := filepath.WalkDir(directory, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}

		if ctx.Err() != nil {
			return ctx.Err()
		}

		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("rule directory must not contain symbolic links: %s", path)
		}

		if entry.IsDir() || !strings.HasSuffix(path, ".yml") && !strings.HasSuffix(path, ".yaml") {
			return nil
		}

		if !entry.Type().IsRegular() {
			return fmt.Errorf("rule input must be a regular file: %s", path)
		}

		files++
		if files > maxRuleDocuments {
			return fmt.Errorf("rule collection exceeds %d documents", maxRuleDocuments)
		}

		data, err := readRule(path)
		if err != nil {
			return err
		}

		relative, err := filepath.Rel(directory, path)
		if err != nil {
			return err
		}

		return visit(filepath.ToSlash(relative), data)
	})
	if err != nil {
		return err
	}

	if files == 0 {
		return fmt.Errorf("no YAML rule documents found")
	}

	return nil
}

func readRule(path string) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()

	return io.ReadAll(io.LimitReader(file, mql.MaxRuleBytes+1))
}
