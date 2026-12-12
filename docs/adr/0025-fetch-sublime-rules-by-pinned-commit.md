# Fetch Sublime's rules by pinned commit instead of storing copies

`core/reference-data/sublime-rules/source.json` pins a tested commit of [sublime-rules](https://github.com/sublime-security/sublime-rules).
A commit fixes both the file list and the contents while allowing the production pin and historical tests to advance independently.
A submodule would require a separate acquisition step for consumers of the packaged CLI.

On a cache miss, `isomorphic-git` fetches that exact commit at depth one over HTTPS into a private bare repository.
The client checks the commit identity, reads its trees and selects only the root `LICENSE` and regular `detection-rules/*.yml` files.
It compares each file's Git blob ID with the tree entry and checks the staged files again before publishing the directory by rename.
The download limits apply to the HTTP bodies and selected files. They do not bound Git's memory use while expanding a pack.

Each reuse checks the complete inventory and file hashes against the local `verified.json`.
This detects damage and assumes a trusted local cache. An invalid entry stays untouched.
`--offline` allows only a verified cache hit unless the caller supplies local rules and a revision.

Tests and benchmarks use the same cache. Each fixture manifest records the upstream path, commit, Git blob ID and SHA-256.
`npm run mql:rules` verifies the source for every entry, even when a local copy exists.
The Go tests check the local inventory and SHA-256 offline. Git ignores the copies and the licence stays in the cache.
