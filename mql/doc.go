// Package mql runs Sublime Security's email detection rules offline, one by one.
// Rules are written in MQL, Sublime's Message Query Language, one condition per rule.
// Engine parses each rule, translates it to CEL, Google's expression language, and runs it.
// Input is evidence: email fields caller already extracted, never raw email message.
// Witness names links that made rule match, so people can verify why it matched.
// Results are match, no match, null, incomplete or evaluation error, never phishing verdict.
package mql
