# Complete WordPress recipient-link rule

The [rule manifest](rules.json) records the source commit, path, Git blob ID and SHA-256 for Sublime's MIT-licensed WordPress rule.
Run `npm run mql:rules` to prepare `link_wordress_recipient_email.yml`. The filename retains the upstream spelling.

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
