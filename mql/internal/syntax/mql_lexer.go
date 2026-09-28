// Code generated from MQL.g4 by ANTLR 4.13.1. DO NOT EDIT.

package syntax

import (
	"fmt"
	"github.com/antlr4-go/antlr/v4"
	"sync"
	"unicode"
)

// Suppress unused import error
var _ = fmt.Printf
var _ = sync.Once{}
var _ = unicode.IsLetter

type MQLLexer struct {
	*antlr.BaseLexer
	channelNames []string
	modeNames    []string
	// TODO: EOF string
}

var MQLLexerLexerStaticData struct {
	once                   sync.Once
	serializedATN          []int32
	ChannelNames           []string
	ModeNames              []string
	LiteralNames           []string
	SymbolicNames          []string
	RuleNames              []string
	PredictionContextCache *antlr.PredictionContextCache
	atn                    *antlr.ATN
	decisionToDFA          []*antlr.DFA
}

func mqllexerLexerInit() {
	staticData := &MQLLexerLexerStaticData
	staticData.ChannelNames = []string{
		"DEFAULT_TOKEN_CHANNEL", "HIDDEN",
	}
	staticData.ModeNames = []string{
		"DEFAULT_MODE",
	}
	staticData.LiteralNames = []string{
		"", "'or'", "'and'", "'not'", "'in'", "'is'", "'null'", "'true'", "'false'",
		"'=='", "'!='", "'<='", "'['", "']'", "", "'('", "')'", "','",
	}
	staticData.SymbolicNames = []string{
		"", "OR", "AND", "NOT", "IN", "IS", "NULL", "TRUE", "FALSE", "EQUAL",
		"NOT_EQUAL", "LESS_EQUAL", "LBRACKET", "RBRACKET", "INTEGER", "LPAREN",
		"RPAREN", "COMMA", "PATH", "STRING", "COMMENT", "SPACE",
	}
	staticData.RuleNames = []string{
		"OR", "AND", "NOT", "IN", "IS", "NULL", "TRUE", "FALSE", "EQUAL", "NOT_EQUAL",
		"LESS_EQUAL", "LBRACKET", "RBRACKET", "INTEGER", "LPAREN", "RPAREN",
		"COMMA", "PATH", "STRING", "COMMENT", "SPACE", "IDENT", "HEX", "ESCAPE",
	}
	staticData.PredictionContextCache = antlr.NewPredictionContextCache()
	staticData.serializedATN = []int32{
		4, 0, 21, 202, 6, -1, 2, 0, 7, 0, 2, 1, 7, 1, 2, 2, 7, 2, 2, 3, 7, 3, 2,
		4, 7, 4, 2, 5, 7, 5, 2, 6, 7, 6, 2, 7, 7, 7, 2, 8, 7, 8, 2, 9, 7, 9, 2,
		10, 7, 10, 2, 11, 7, 11, 2, 12, 7, 12, 2, 13, 7, 13, 2, 14, 7, 14, 2, 15,
		7, 15, 2, 16, 7, 16, 2, 17, 7, 17, 2, 18, 7, 18, 2, 19, 7, 19, 2, 20, 7,
		20, 2, 21, 7, 21, 2, 22, 7, 22, 2, 23, 7, 23, 1, 0, 1, 0, 1, 0, 1, 1, 1,
		1, 1, 1, 1, 1, 1, 2, 1, 2, 1, 2, 1, 2, 1, 3, 1, 3, 1, 3, 1, 4, 1, 4, 1,
		4, 1, 5, 1, 5, 1, 5, 1, 5, 1, 5, 1, 6, 1, 6, 1, 6, 1, 6, 1, 6, 1, 7, 1,
		7, 1, 7, 1, 7, 1, 7, 1, 7, 1, 8, 1, 8, 1, 8, 1, 9, 1, 9, 1, 9, 1, 10, 1,
		10, 1, 10, 1, 11, 1, 11, 1, 12, 1, 12, 1, 13, 1, 13, 1, 13, 5, 13, 99,
		8, 13, 10, 13, 12, 13, 102, 9, 13, 3, 13, 104, 8, 13, 1, 14, 1, 14, 1,
		15, 1, 15, 1, 16, 1, 16, 1, 17, 1, 17, 3, 17, 114, 8, 17, 1, 17, 1, 17,
		1, 17, 5, 17, 119, 8, 17, 10, 17, 12, 17, 122, 9, 17, 3, 17, 124, 8, 17,
		1, 18, 1, 18, 1, 18, 5, 18, 129, 8, 18, 10, 18, 12, 18, 132, 9, 18, 1,
		18, 1, 18, 1, 18, 1, 18, 1, 18, 5, 18, 139, 8, 18, 10, 18, 12, 18, 142,
		9, 18, 1, 18, 3, 18, 145, 8, 18, 1, 19, 1, 19, 1, 19, 1, 19, 5, 19, 151,
		8, 19, 10, 19, 12, 19, 154, 9, 19, 1, 19, 1, 19, 1, 20, 4, 20, 159, 8,
		20, 11, 20, 12, 20, 160, 1, 20, 1, 20, 1, 21, 1, 21, 5, 21, 167, 8, 21,
		10, 21, 12, 21, 170, 9, 21, 1, 22, 1, 22, 1, 23, 1, 23, 1, 23, 1, 23, 1,
		23, 1, 23, 1, 23, 1, 23, 3, 23, 182, 8, 23, 1, 23, 3, 23, 185, 8, 23, 1,
		23, 3, 23, 188, 8, 23, 1, 23, 3, 23, 191, 8, 23, 1, 23, 3, 23, 194, 8,
		23, 1, 23, 3, 23, 197, 8, 23, 1, 23, 1, 23, 3, 23, 201, 8, 23, 0, 0, 24,
		1, 1, 3, 2, 5, 3, 7, 4, 9, 5, 11, 6, 13, 7, 15, 8, 17, 9, 19, 10, 21, 11,
		23, 12, 25, 13, 27, 14, 29, 15, 31, 16, 33, 17, 35, 18, 37, 19, 39, 20,
		41, 21, 43, 0, 45, 0, 47, 0, 1, 0, 10, 1, 0, 49, 57, 1, 0, 48, 57, 3, 0,
		0, 31, 34, 34, 92, 92, 1, 0, 39, 39, 2, 0, 10, 10, 13, 13, 3, 0, 9, 10,
		13, 13, 32, 32, 3, 0, 65, 90, 95, 95, 97, 122, 4, 0, 48, 57, 65, 90, 95,
		95, 97, 122, 3, 0, 48, 57, 65, 70, 97, 102, 6, 0, 34, 34, 39, 39, 92, 92,
		110, 110, 114, 114, 116, 116, 218, 0, 1, 1, 0, 0, 0, 0, 3, 1, 0, 0, 0,
		0, 5, 1, 0, 0, 0, 0, 7, 1, 0, 0, 0, 0, 9, 1, 0, 0, 0, 0, 11, 1, 0, 0, 0,
		0, 13, 1, 0, 0, 0, 0, 15, 1, 0, 0, 0, 0, 17, 1, 0, 0, 0, 0, 19, 1, 0, 0,
		0, 0, 21, 1, 0, 0, 0, 0, 23, 1, 0, 0, 0, 0, 25, 1, 0, 0, 0, 0, 27, 1, 0,
		0, 0, 0, 29, 1, 0, 0, 0, 0, 31, 1, 0, 0, 0, 0, 33, 1, 0, 0, 0, 0, 35, 1,
		0, 0, 0, 0, 37, 1, 0, 0, 0, 0, 39, 1, 0, 0, 0, 0, 41, 1, 0, 0, 0, 1, 49,
		1, 0, 0, 0, 3, 52, 1, 0, 0, 0, 5, 56, 1, 0, 0, 0, 7, 60, 1, 0, 0, 0, 9,
		63, 1, 0, 0, 0, 11, 66, 1, 0, 0, 0, 13, 71, 1, 0, 0, 0, 15, 76, 1, 0, 0,
		0, 17, 82, 1, 0, 0, 0, 19, 85, 1, 0, 0, 0, 21, 88, 1, 0, 0, 0, 23, 91,
		1, 0, 0, 0, 25, 93, 1, 0, 0, 0, 27, 103, 1, 0, 0, 0, 29, 105, 1, 0, 0,
		0, 31, 107, 1, 0, 0, 0, 33, 109, 1, 0, 0, 0, 35, 123, 1, 0, 0, 0, 37, 144,
		1, 0, 0, 0, 39, 146, 1, 0, 0, 0, 41, 158, 1, 0, 0, 0, 43, 164, 1, 0, 0,
		0, 45, 171, 1, 0, 0, 0, 47, 173, 1, 0, 0, 0, 49, 50, 5, 111, 0, 0, 50,
		51, 5, 114, 0, 0, 51, 2, 1, 0, 0, 0, 52, 53, 5, 97, 0, 0, 53, 54, 5, 110,
		0, 0, 54, 55, 5, 100, 0, 0, 55, 4, 1, 0, 0, 0, 56, 57, 5, 110, 0, 0, 57,
		58, 5, 111, 0, 0, 58, 59, 5, 116, 0, 0, 59, 6, 1, 0, 0, 0, 60, 61, 5, 105,
		0, 0, 61, 62, 5, 110, 0, 0, 62, 8, 1, 0, 0, 0, 63, 64, 5, 105, 0, 0, 64,
		65, 5, 115, 0, 0, 65, 10, 1, 0, 0, 0, 66, 67, 5, 110, 0, 0, 67, 68, 5,
		117, 0, 0, 68, 69, 5, 108, 0, 0, 69, 70, 5, 108, 0, 0, 70, 12, 1, 0, 0,
		0, 71, 72, 5, 116, 0, 0, 72, 73, 5, 114, 0, 0, 73, 74, 5, 117, 0, 0, 74,
		75, 5, 101, 0, 0, 75, 14, 1, 0, 0, 0, 76, 77, 5, 102, 0, 0, 77, 78, 5,
		97, 0, 0, 78, 79, 5, 108, 0, 0, 79, 80, 5, 115, 0, 0, 80, 81, 5, 101, 0,
		0, 81, 16, 1, 0, 0, 0, 82, 83, 5, 61, 0, 0, 83, 84, 5, 61, 0, 0, 84, 18,
		1, 0, 0, 0, 85, 86, 5, 33, 0, 0, 86, 87, 5, 61, 0, 0, 87, 20, 1, 0, 0,
		0, 88, 89, 5, 60, 0, 0, 89, 90, 5, 61, 0, 0, 90, 22, 1, 0, 0, 0, 91, 92,
		5, 91, 0, 0, 92, 24, 1, 0, 0, 0, 93, 94, 5, 93, 0, 0, 94, 26, 1, 0, 0,
		0, 95, 104, 5, 48, 0, 0, 96, 100, 7, 0, 0, 0, 97, 99, 7, 1, 0, 0, 98, 97,
		1, 0, 0, 0, 99, 102, 1, 0, 0, 0, 100, 98, 1, 0, 0, 0, 100, 101, 1, 0, 0,
		0, 101, 104, 1, 0, 0, 0, 102, 100, 1, 0, 0, 0, 103, 95, 1, 0, 0, 0, 103,
		96, 1, 0, 0, 0, 104, 28, 1, 0, 0, 0, 105, 106, 5, 40, 0, 0, 106, 30, 1,
		0, 0, 0, 107, 108, 5, 41, 0, 0, 108, 32, 1, 0, 0, 0, 109, 110, 5, 44, 0,
		0, 110, 34, 1, 0, 0, 0, 111, 124, 5, 46, 0, 0, 112, 114, 5, 46, 0, 0, 113,
		112, 1, 0, 0, 0, 113, 114, 1, 0, 0, 0, 114, 115, 1, 0, 0, 0, 115, 120,
		3, 43, 21, 0, 116, 117, 5, 46, 0, 0, 117, 119, 3, 43, 21, 0, 118, 116,
		1, 0, 0, 0, 119, 122, 1, 0, 0, 0, 120, 118, 1, 0, 0, 0, 120, 121, 1, 0,
		0, 0, 121, 124, 1, 0, 0, 0, 122, 120, 1, 0, 0, 0, 123, 111, 1, 0, 0, 0,
		123, 113, 1, 0, 0, 0, 124, 36, 1, 0, 0, 0, 125, 130, 5, 34, 0, 0, 126,
		129, 3, 47, 23, 0, 127, 129, 8, 2, 0, 0, 128, 126, 1, 0, 0, 0, 128, 127,
		1, 0, 0, 0, 129, 132, 1, 0, 0, 0, 130, 128, 1, 0, 0, 0, 130, 131, 1, 0,
		0, 0, 131, 133, 1, 0, 0, 0, 132, 130, 1, 0, 0, 0, 133, 145, 5, 34, 0, 0,
		134, 140, 5, 39, 0, 0, 135, 136, 5, 39, 0, 0, 136, 139, 5, 39, 0, 0, 137,
		139, 8, 3, 0, 0, 138, 135, 1, 0, 0, 0, 138, 137, 1, 0, 0, 0, 139, 142,
		1, 0, 0, 0, 140, 138, 1, 0, 0, 0, 140, 141, 1, 0, 0, 0, 141, 143, 1, 0,
		0, 0, 142, 140, 1, 0, 0, 0, 143, 145, 5, 39, 0, 0, 144, 125, 1, 0, 0, 0,
		144, 134, 1, 0, 0, 0, 145, 38, 1, 0, 0, 0, 146, 147, 5, 47, 0, 0, 147,
		148, 5, 47, 0, 0, 148, 152, 1, 0, 0, 0, 149, 151, 8, 4, 0, 0, 150, 149,
		1, 0, 0, 0, 151, 154, 1, 0, 0, 0, 152, 150, 1, 0, 0, 0, 152, 153, 1, 0,
		0, 0, 153, 155, 1, 0, 0, 0, 154, 152, 1, 0, 0, 0, 155, 156, 6, 19, 0, 0,
		156, 40, 1, 0, 0, 0, 157, 159, 7, 5, 0, 0, 158, 157, 1, 0, 0, 0, 159, 160,
		1, 0, 0, 0, 160, 158, 1, 0, 0, 0, 160, 161, 1, 0, 0, 0, 161, 162, 1, 0,
		0, 0, 162, 163, 6, 20, 0, 0, 163, 42, 1, 0, 0, 0, 164, 168, 7, 6, 0, 0,
		165, 167, 7, 7, 0, 0, 166, 165, 1, 0, 0, 0, 167, 170, 1, 0, 0, 0, 168,
		166, 1, 0, 0, 0, 168, 169, 1, 0, 0, 0, 169, 44, 1, 0, 0, 0, 170, 168, 1,
		0, 0, 0, 171, 172, 7, 8, 0, 0, 172, 46, 1, 0, 0, 0, 173, 200, 5, 92, 0,
		0, 174, 201, 7, 9, 0, 0, 175, 176, 5, 117, 0, 0, 176, 177, 5, 123, 0, 0,
		177, 178, 1, 0, 0, 0, 178, 179, 3, 45, 22, 0, 179, 181, 3, 45, 22, 0, 180,
		182, 3, 45, 22, 0, 181, 180, 1, 0, 0, 0, 181, 182, 1, 0, 0, 0, 182, 184,
		1, 0, 0, 0, 183, 185, 3, 45, 22, 0, 184, 183, 1, 0, 0, 0, 184, 185, 1,
		0, 0, 0, 185, 187, 1, 0, 0, 0, 186, 188, 3, 45, 22, 0, 187, 186, 1, 0,
		0, 0, 187, 188, 1, 0, 0, 0, 188, 190, 1, 0, 0, 0, 189, 191, 3, 45, 22,
		0, 190, 189, 1, 0, 0, 0, 190, 191, 1, 0, 0, 0, 191, 193, 1, 0, 0, 0, 192,
		194, 3, 45, 22, 0, 193, 192, 1, 0, 0, 0, 193, 194, 1, 0, 0, 0, 194, 196,
		1, 0, 0, 0, 195, 197, 3, 45, 22, 0, 196, 195, 1, 0, 0, 0, 196, 197, 1,
		0, 0, 0, 197, 198, 1, 0, 0, 0, 198, 199, 5, 125, 0, 0, 199, 201, 1, 0,
		0, 0, 200, 174, 1, 0, 0, 0, 200, 175, 1, 0, 0, 0, 201, 48, 1, 0, 0, 0,
		21, 0, 100, 103, 113, 120, 123, 128, 130, 138, 140, 144, 152, 160, 168,
		181, 184, 187, 190, 193, 196, 200, 1, 6, 0, 0,
	}
	deserializer := antlr.NewATNDeserializer(nil)
	staticData.atn = deserializer.Deserialize(staticData.serializedATN)
	atn := staticData.atn
	staticData.decisionToDFA = make([]*antlr.DFA, len(atn.DecisionToState))
	decisionToDFA := staticData.decisionToDFA
	for index, state := range atn.DecisionToState {
		decisionToDFA[index] = antlr.NewDFA(state, index)
	}
}

// MQLLexerInit initializes any static state used to implement MQLLexer. By default the
// static state used to implement the lexer is lazily initialized during the first call to
// NewMQLLexer(). You can call this function if you wish to initialize the static state ahead
// of time.
func MQLLexerInit() {
	staticData := &MQLLexerLexerStaticData
	staticData.once.Do(mqllexerLexerInit)
}

// NewMQLLexer produces a new lexer instance for the optional input antlr.CharStream.
func NewMQLLexer(input antlr.CharStream) *MQLLexer {
	MQLLexerInit()
	l := new(MQLLexer)
	l.BaseLexer = antlr.NewBaseLexer(input)
	staticData := &MQLLexerLexerStaticData
	l.Interpreter = antlr.NewLexerATNSimulator(l, staticData.atn, staticData.decisionToDFA, staticData.PredictionContextCache)
	l.channelNames = staticData.ChannelNames
	l.modeNames = staticData.ModeNames
	l.RuleNames = staticData.RuleNames
	l.LiteralNames = staticData.LiteralNames
	l.SymbolicNames = staticData.SymbolicNames
	l.GrammarFileName = "MQL.g4"
	// TODO: l.EOF = antlr.TokenEOF

	return l
}

// MQLLexer tokens.
const (
	MQLLexerOR         = 1
	MQLLexerAND        = 2
	MQLLexerNOT        = 3
	MQLLexerIN         = 4
	MQLLexerIS         = 5
	MQLLexerNULL       = 6
	MQLLexerTRUE       = 7
	MQLLexerFALSE      = 8
	MQLLexerEQUAL      = 9
	MQLLexerNOT_EQUAL  = 10
	MQLLexerLESS_EQUAL = 11
	MQLLexerLBRACKET   = 12
	MQLLexerRBRACKET   = 13
	MQLLexerINTEGER    = 14
	MQLLexerLPAREN     = 15
	MQLLexerRPAREN     = 16
	MQLLexerCOMMA      = 17
	MQLLexerPATH       = 18
	MQLLexerSTRING     = 19
	MQLLexerCOMMENT    = 20
	MQLLexerSPACE      = 21
)
