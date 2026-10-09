# Fetch Sublime's rules by pinned commit instead of storing copies

Sublime's detection rules are fetched into a user cache, not stored in this repository.
`core/reference-data/sublime-rules/source.json` pins one commit of [sublime-rules](https://github.com/sublime-security/sublime-rules), the tested baseline.
On first use the commit's archive is downloaded and unpacked, and every rule file is checked against git's own content hash for that commit before use.
Tests and benchmarks use the same mechanism. Their fixture folders list the rules they need with commit and git blob hash, and a verified copy is written there at test time, ignored by git.

Sublime publishes no tags, releases or signatures, and its rules change daily, so a commit hash is the only stable identity.
A git submodule, as Hayabusa ships its rules, was rejected. npm installs and source archives do not reliably include submodules, and runtime updates would still need a second mechanism.
Archive bytes from GitHub can change while a commit's contents cannot, so checks compare file contents, never archive checksums.
This keeps Sublime's files and their licence out of the repository and out of reach of our own data in the same folders.
Automatic updates beyond the pinned commit, checked before activation and keeping the last good set, follow as a separate change.
