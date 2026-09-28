#!/bin/sh
set -eu

# Supply the official ANTLR 4.13.1 complete JAR explicitly; generation is offline.
# https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/parser/gen/generate.sh
# Uses the same generator and Go runtime version as CEL-Go v0.32.0.
jar=${ANTLR_JAR:?Set ANTLR_JAR to the absolute path of antlr-4.13.1-complete.jar}
case "$jar" in
    /*) ;;
    *) echo 'ANTLR_JAR must be an absolute path' >&2; exit 1 ;;
esac
expected=bc13a9c57a8dd7d5196888211e5ede657cb64a3ce968608697e4f668251a8487
actual=$(sha256sum "$jar")
if [ "${actual%% *}" != "$expected" ]; then
    echo 'ANTLR_JAR does not match the pinned ANTLR 4.13.1 checksum' >&2
    exit 1
fi
cd "$(dirname "$0")"
java -Xmx256M -jar "$jar" -Dlanguage=Go -package syntax -no-visitor -no-listener MQL.g4
# ANTLR 4.13.1 emits a label-use goto after return, which go vet rejects.
# Move that unconditional jump to the immediately following label instead.
# This preserves control flow and keeps all checks enabled for generated Go.
awk '
    /^errorExit:$/ { print "\tgoto errorExit" }
    /goto errorExit \/\/ Trick to prevent compiler error if the label is not used/ { next }
    { print }
' mql_parser.go > mql_parser.go.tmp
mv mql_parser.go.tmp mql_parser.go
gofmt -w mql_lexer.go mql_parser.go
rm -f MQL.interp MQL.tokens MQLLexer.interp MQLLexer.tokens
