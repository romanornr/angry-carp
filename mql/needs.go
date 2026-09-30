package mql

import (
	"errors"
	"maps"
	"slices"
	"strings"
	"unicode"

	"github.com/antlr4-go/antlr/v4"
	"github.com/romanornr/angry-carp/mql/internal/syntax"
)

// Needs lists what a rule refers to, read from its words even when the parser rejects it.
// It helps plan engine work, and it does not prove the engine can run the rule.
type Needs struct {
	Functions    []string `json:"functions"`
	Fields       []string `json:"fields"`
	Lists        []string `json:"lists"`
	Constructs   []string `json:"constructs"`
	Unreadable   []string `json:"unreadable"`
	Capabilities []string `json:"capabilities"`
}

// Function name prefixes for rules that need more than the email, such as sender history.
// Matching by prefix is a heuristic, and says nothing about where that work would run.
var capabilityPrefixes = []struct{ prefix, capability string }{
	{"ml.", "model_inference"}, {"beta.ml_", "model_inference"}, {"beta.ocr", "model_inference"},
	{"profile.", "profile_data"}, {"beta.profile.", "profile_data"},
	{"network.", "network_lookup"},
	{"file.", "file_processing"}, {"beta.file.", "file_processing"}, {"beta.parse_exif", "file_processing"}, {"beta.scan_qr", "file_processing"},
}

// Text the grammar cannot read, mapped to the documented MQL construct it belongs to.
// Unlisted text stays in Unreadable only, since naming it would be a guess.
var constructText = map[string]string{
	"<": "comparison", ">": "comparison", ">=": "comparison",
	"=~": "case_insensitive_equality", "!~": "case_insensitive_equality",
	"+": "arithmetic", "-": "arithmetic", "*": "arithmetic", "/": "arithmetic",
}

var errScanTooLarge = errors.New("rule source exceeds scan limit")

// ScanNeeds inventories one MQL source. Sources larger than a rule document are refused, not truncated.
// Unreadable text is whatever the lexer skipped between tokens, so no error message is parsed.
func ScanNeeds(source string) (Needs, error) {
	if len(source) > MaxRuleBytes {
		return Needs{}, errScanTooLarge
	}
	lexer := syntax.NewMQLLexer(antlr.NewInputStream(source))
	lexer.RemoveErrorListeners()
	tokens := lexer.GetAllTokens()
	runes := []rune(source)

	functions, fields, lists, constructs, unreadable, capabilities := set{}, set{}, set{}, set{}, set{}, set{}
	var previous antlr.Token
	end := 0
	for i, token := range tokens {
		gap := uncommented(string(runes[end:token.GetStart()]))
		for _, text := range strings.FieldsFunc(gap, unicode.IsSpace) {
			unreadable[text] = true
			if text == "~" && previous != nil && previous.GetTokenType() == syntax.MQLLexerIN {
				constructs["case_insensitive_in"] = true
			} else if construct := constructText[text]; construct != "" {
				constructs[construct] = true
			}
		}
		end = token.GetStop() + 1

		if token.GetTokenType() == syntax.MQLLexerPATH {
			name := token.GetText()
			call := i+1 < len(tokens) && tokens[i+1].GetTokenType() == syntax.MQLLexerLPAREN
			switch {
			case strings.HasSuffix(strings.TrimSpace(gap), "$"):
				lists[name] = true
				capabilities["named_lists"] = true
			case name == "of" && call:
				// Quorum, as in "2 of (a, b, c)", is true when at least two conditions hold, so it is no function.
				constructs["quorum_of"] = true
			case call:
				functions[name] = true
				if capability := capabilityOf(name); capability != "" {
					capabilities[capability] = true
				}
			case name == ".":
				// The current item of the enclosing loop, not a field.
			default:
				fields[name] = true
				if name == "attachments" || strings.HasPrefix(name, "attachments.") {
					capabilities["attachments"] = true
				}
			}
		}
		previous = token
	}
	for _, text := range strings.FieldsFunc(uncommented(string(runes[min(end, len(runes)):])), unicode.IsSpace) {
		unreadable[text] = true
	}
	return Needs{functions.sorted(), fields.sorted(), lists.sorted(), constructs.sorted(), unreadable.sorted(), capabilities.sorted()}, nil
}

func capabilityOf(name string) string {
	for _, entry := range capabilityPrefixes {
		if strings.HasPrefix(name, entry.prefix) {
			return entry.capability
		}
	}
	return ""
}

// Skipped comments sit in the gaps between tokens too, and are not unreadable text.
func uncommented(gap string) string {
	lines := strings.Split(gap, "\n")
	for i, line := range lines {
		if before, _, found := strings.Cut(line, "//"); found {
			lines[i] = before
		}
	}
	return strings.Join(lines, "\n")
}

// ScanYAMLNeeds scans one rule document's source. Unreadable documents return an error, never empty needs.
func ScanYAMLNeeds(data []byte) (Needs, error) {
	if len(data) > MaxRuleBytes {
		return Needs{}, errScanTooLarge
	}
	document, err := decodeRule(data)
	if err != nil {
		return Needs{}, err
	}
	if strings.TrimSpace(document.Source) == "" {
		return Needs{}, errors.New("rule document has no source")
	}
	return ScanNeeds(document.Source)
}

type set map[string]bool

func (s set) sorted() []string {
	values := make([]string, 0, len(s))
	for value := range s {
		values = append(values, value)
	}
	slices.Sort(values)
	return values
}

// Functions and fields this engine version implements, used only to predict coverage gaps.
// Compilation stays the authority. A test compiles an example of every function listed here.
var supportedFunctions = set{
	"any": true, "length": true, "keys": true, "values": true, "flatten": true, "strings.scan_base64": true,
	"strings.contains": true, "strings.icontains": true, "strings.ends_with": true, "regex.imatch": true, "regex.icontains": true,
}

// Relative paths are read inside body.links, or after recipients.to[0].
var supportedRelativeFields = set{".email.email": true, ".email.domain.valid": true}

func init() {
	for path := range linkFields {
		supportedRelativeFields["."+path] = true
	}
}

func supportedField(name string) bool {
	if strings.HasPrefix(name, ".") {
		return supportedRelativeFields[name]
	}
	if name == "recipients.to" {
		return true
	}
	_, ok := rootFields[name]
	return ok
}

// Gap is one feature this engine lacks for a rule, such as a function or a field.
type Gap struct {
	Kind GapKind `json:"kind"`
	Name string  `json:"name"`
}

// GapKind groups gaps. Capability gaps need services outside the engine, such as a trained model.
type GapKind string

// Unreadable gaps are characters the parser could not read, such as a symbol MQL has and this engine lacks.
const (
	GapConstruct  GapKind = "construct"
	GapFunction   GapKind = "function"
	GapField      GapKind = "field"
	GapUnreadable GapKind = "unreadable"
	GapCapability GapKind = "capability"
)

// String writes a gap as kind:name, the label coverage reports count by.
func (g Gap) String() string { return string(g.Kind) + ":" + g.Name }

// Gaps predicts what this engine lacks to import a rule with these needs, one entry per missing feature.
func Gaps(needs Needs) []Gap {
	gaps := map[Gap]bool{}
	for _, construct := range needs.Constructs {
		gaps[Gap{GapConstruct, construct}] = true
	}
	if len(needs.Lists) > 0 {
		gaps[Gap{GapConstruct, "named_list"}] = true
	}
	for _, text := range needs.Unreadable {
		if _, named := constructText[text]; !named && text != "$" && text != "~" {
			gaps[Gap{GapUnreadable, text}] = true
		}
	}
	for _, function := range needs.Functions {
		if !supportedFunctions[function] {
			gaps[Gap{GapFunction, function}] = true
		}
	}
	for _, field := range needs.Fields {
		if !supportedField(field) {
			gaps[Gap{GapField, field}] = true
		}
	}
	for _, capability := range needs.Capabilities {
		gaps[Gap{GapCapability, capability}] = true
	}
	sorted := slices.Collect(maps.Keys(gaps))
	slices.SortFunc(sorted, func(a, b Gap) int { return strings.Compare(a.String(), b.String()) })
	return sorted
}
