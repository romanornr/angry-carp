// Package mql runs Sublime Security's email detection rules offline, one rule at a time.
// Rules are written in MQL, Sublime's Message Query Language, as one condition per rule.
// The engine parses a rule, translates it to CEL, Google's expression language, and runs it.
// Input is evidence: email fields the caller already extracted, never the raw message.
// A witness names the links that made a rule match, so a person can check the reason.
// Results are match, no match, null, incomplete or evaluation error, never a phishing verdict.
package mql
