// Grammar for the supported subset, authored for this project.
// https://docs.sublime.security/docs/syntax
// https://docs.sublime.security/docs/null-handling
// The grammar structure follows CEL-Go's layered ANTLR expressions:
// https://github.com/cel-expr/cel-go/blob/f2039bc647bca407d882d90436fc8b91bab1ae62/parser/gen/CEL.g4
// This is not a copy of Sublime's unpublished parser.
grammar MQL;

start: disjunction EOF;
disjunction: conjunction (OR conjunction)*;
conjunction: negation (AND negation)*;
negation: NOT negation | comparison;
comparison: primary ((EQUAL | NOT_EQUAL | LESS_EQUAL | NOT? IN) primary | IS NOT? NULL)?;
primary
    : literal
    | PATH (LBRACKET INTEGER RBRACKET PATH)? (LPAREN arguments? RPAREN)?
    | LPAREN arguments RPAREN
    ;
arguments: disjunction (COMMA disjunction)*;
literal: TRUE | FALSE | NULL | STRING | INTEGER;

OR: 'or';
AND: 'and';
NOT: 'not';
IN: 'in';
IS: 'is';
NULL: 'null';
TRUE: 'true';
FALSE: 'false';
EQUAL: '==';
NOT_EQUAL: '!=';
LESS_EQUAL: '<=';
LBRACKET: '[';
RBRACKET: ']';
INTEGER: '0' | [1-9] [0-9]*;
LPAREN: '(';
RPAREN: ')';
COMMA: ',';
PATH: '.' | '.'? IDENT ('.' IDENT)*;
STRING
    : '"' (ESCAPE | ~["\\\u0000-\u001F])* '"'
    | '\'' ('\'\'' | ~['])* '\''
    ;
COMMENT: '//' ~[\r\n]* -> skip;
SPACE: [ \r\n\t]+ -> skip;
fragment IDENT: [a-zA-Z_] [a-zA-Z_0-9]*;
fragment HEX: [0-9a-fA-F];
fragment ESCAPE: '\\' ([rnt'"\\] | 'u{' HEX HEX HEX? HEX? HEX? HEX? HEX? HEX? '}');
