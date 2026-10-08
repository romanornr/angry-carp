// Package mql reads Sublime MQL detection rules: the YAML document and its condition syntax tree.
// Package evaluator runs them.
// The split follows sigma-go, which keeps rule parsing in its root package and matching in evaluator.
// https://github.com/bradleyjkemp/sigma-go/tree/0c42bd984cf291871b99c4e34f380132bfc5980c
package mql
