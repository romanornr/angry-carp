package evaluator

import (
	"encoding/base64"
	"regexp"
	"strings"
	"unicode/utf8"

	"cel.dev/cel-go/cel"
	"cel.dev/cel-go/common/operators"
	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
	"github.com/romanornr/angry-carp/mql"
)

// maxScanBytes keeps scanner input at 16 KiB, below evidence string limit, as no measured rule needs more.
const maxScanBytes = 16 * 1024

// base64Candidates finds text like Sublime's default scanner: padded alphabet, lines joined.
// Candidate search is original code, checked against Sublime's answers on synthetic mail.
// Go's standard encoding/base64 package decodes candidates, including padding checks.
// https://docs.sublime.security/docs/strings-module#scan_base64
var base64Candidates = regexp.MustCompile(`[A-Za-z0-9+/]{6,}(?:\r?\n[A-Za-z0-9+/]+)*(?:\r?\n)?=*`)

func scanBase64(value ref.Val) ref.Val {
	text, ok := value.(types.String)
	if !ok {
		return types.NewErr("expected scanner string")
	}

	if len(text) > maxScanBytes {
		return types.WrapErr(errInputLimit)
	}
	decoded := []string{}

	appendDecoded := func(token string) bool {
		bytes, err := base64.StdEncoding.DecodeString(token)
		if err != nil || !utf8.Valid(bytes) || strings.ContainsRune(string(bytes), 0) {
			return false
		}
		decoded = append(decoded, string(bytes))

		return true
	}
	for _, candidate := range base64Candidates.FindAllString(string(text), -1) {
		if !appendDecoded(candidate) && strings.Contains(candidate, "\n") {
			for _, line := range strings.Split(candidate, "\n") {
				for _, token := range base64Candidates.FindAllString(strings.TrimSuffix(line, "\r"), -1) {
					appendDecoded(token)
				}
			}
		}

		if len(decoded) > 512 {
			return types.WrapErr(errInputLimit)
		}
	}

	return types.DefaultTypeAdapter.NativeToValue(decoded)
}

func (c *compiler) lowerBase64(n mql.Call, iterator *iteration, depth int) (lowered, *mql.Diagnostic) {
	if len(n.Args) != 1 {
		return lowered{}, c.fail(n, "scan_base64 supports only its default options")
	}

	source, err := c.lower(n.Args[0], iterator, depth+1)
	if err != nil {
		return lowered{}, err
	}

	b := expressionBuilder{c, n.Position()}
	if source.kind == nullValue {
		return lowered{kind: stringsValue, expr: b.list(), present: b.literal(types.True)}, nil
	}

	if source.kind != stringValue {
		return lowered{}, c.fail(n, "scan_base64 requires a string")
	}
	c.patternCosts["mql_scan_base64_string"] = 8
	c.options = append(c.options, cel.Function("mql_scan_base64", cel.Overload("mql_scan_base64_string", []*cel.Type{cel.StringType}, cel.ListType(cel.StringType), cel.UnaryBinding(scanBase64))))

	return lowered{kind: stringsValue, expr: b.call(operators.Conditional, source.present, b.call("mql_scan_base64", source.expr), b.list()), present: b.literal(types.True)}, nil
}
