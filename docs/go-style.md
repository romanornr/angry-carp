# Go style

This covers the Go engine in `mql/`. It follows the [TypeScript style](typescript-style.md) where the languages allow,
so both halves of the repository read the same way.

## Run the checks

From `mql/`, run `go vet ./...`, `go test ./...` and `golangci-lint run ./...`.
`golangci-lint run --fix ./...` inserts missing blank lines. One pass settles them.
The pre-commit hook runs `golangci-lint` whenever staged changes touch `mql/*.go`.

`mql/.golangci.yml` enables two linters:

- `revive` with `exported` and `package-comments`: every exported name has a doc comment starting with that name, as Go's conventions require.
- `wsl_v5` with only the blank-line checks listed below.

Generated ANTLR files in `mql/internal/syntax/` are excluded. They are regenerated, never edited.

## Readability

- Keep each expression compact. Length alone is not a reason to split a call or a literal.
- Use blank lines between distinct steps of a function, such as setup, the work, and the result.
  Do not put one after every statement.
- Put a blank line before a comment that opens a new step. wsl cannot check this, so review does.
- Separate functions with one blank line. `gofmt` keeps at most one blank line in a row.
- Prefer fewer concepts over fewer lines. Useful blank lines and comments do not count against simplicity.

Bad: setup, work and result run together.

```go
func decodeParts(parts [][]byte) []string {
	decoded := make([]string, 0, len(parts))
	for _, part := range parts {
		decoded = append(decoded, string(part))
	}
	return decoded
}
```

Good: the same statements, with space between the three steps.
The linter enforces the blank line above `return`. The one above the loop is a judgment call it allows either way.

```go
func decodeParts(parts [][]byte) []string {
	decoded := make([]string, 0, len(parts))

	for _, part := range parts {
		decoded = append(decoded, string(part))
	}

	return decoded
}
```

## Enforced blank-line boundaries

`wsl_v5` comes from [bombsimon/wsl](https://github.com/bombsimon/wsl/blob/c4cd2722ee3cab201b6896961a34645aad90faaf/CHECKS.md) v5.9.0, bundled in golangci-lint v2.13.2.
Its default `if`, loop and `switch` rules are the Go counterpart of the TypeScript padding rules.
Only these checks are enabled:

- `if`, `for`, `range`, `switch`, `type-switch`, `select`: a blank line above the statement.
  One statement may stay directly above it when the block uses its variable, such as `value, err := f()` followed by `if err != nil`.
  This is Go's usual error check, and matches the compact-guard exception in the TypeScript rules.
- `return` and `branch`: a blank line above `return`, `break` or `continue` when its block is longer than two lines.
- `leading-whitespace` and `trailing-whitespace`: no empty first or last line inside a block.

wsl's assignment, declaration, expression and after-block checks stay off.
The TypeScript rules leave those groupings to human judgment, so the Go rules do too.
