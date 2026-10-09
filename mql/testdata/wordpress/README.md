# Complete WordPress recipient-link rule

`link_wordress_recipient_email.yml` is unchanged from Sublime's MIT-licensed
[sublime-rules repository](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/detection-rules/link_wordress_recipient_email.yml).
The filename retains the upstream spelling. Revision:
`1f95e6d8e2f3153707b451812502741acbb4fe9b`. YAML SHA-256:
`1647fb74f7a21a92f2e4095b869b0c80c08cdc33175b169e59f5a68177eb9368`.
The rules are Sublime Security's, MIT-licensed, and not stored in this repository.
`rules.json` lists each by commit and git blob hash.
`npm run mql:rules` (also run by `npm test`) downloads that commit into the user cache, where Sublime's licence stays with its rules, and writes verified copies of the listed rules here, ignored by git.

The JSON fixtures contain synthetic inputs and results obtained on 2026-09-28
from the documented, unauthenticated `https://analyzer.sublime.security/v0/messages/analyze`
API. No corpus or personal mail was sent to that service.

- `base64-reference.json`: 117 default-scanner cases, including padding, candidate
  boundaries, line joining, multiple tokens, Unicode, invalid UTF-8, and NULs.
  Upstream null and empty-array outputs are both represented as empty arrays for
  the supported `any` and `length` operations. Array null tests are unsupported.
- `message-reference.json`: 24 complete EML fixtures evaluated with the full
  unchanged predicate. These cover plaintext and encoded positives, exclusions,
  key counts, cross-link isolation, recipient order, missing fields, and decoding.
- `extraction-reference.json`: synthetic URL and recipient extraction observations.
  Some recipient forms remain explicitly unavailable in our projection.

The public Go tests and real-process TypeScript integration tests consume these
fixtures. They establish agreement on the saved cases, not universal equivalence
with an unpublished implementation or a permanently versioned upstream API.
Imported matches remain separate from
Angry Carp's warning policy. This directory is separate from the six-rule baseline.
