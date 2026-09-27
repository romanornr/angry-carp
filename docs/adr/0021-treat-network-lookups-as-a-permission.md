---
status: accepted
---

# Treat network lookups as a permission and disclose what was skipped

Angry Carp's analysis queries DNS, domain registration (RDAP) and IP registration for the hosts in an email. Benchmarks over hundreds of old phishing emails, repeatable tests and privacy-conscious operators need to run without those lookups.

Network access is therefore a permission given to the analysis, with separate switches for DNS, domain registration and IP registration, as osv-scanner separates its kinds of network use. `--offline` denies all three. The analysis checks the permission when it plans its lookups, before any request exists, as SpamAssassin's local-only mode does. A lookup that is not permitted is recorded as skipped with the reason `offline`, next to the existing `budget` and `cancelled` reasons. The single network function also requires the lookup kind and the permission as arguments, with no default, so a forgotten path fails to compile instead of going online. A request that still reaches it while denied gets its own failure reason, is never retried and counts as a real gap, following pytest-socket's idea of a named blocked outcome. This covers the analyzer's own lookups, not every network use in the process.

Skipped lookups are never dropped. SpamAssassin removes skipped network rules from its result, which would let an offline run look complete. Angry Carp keeps every skipped lookup in the record and says in its output which lookups were switched off. Because the operator chose them, offline skips do not count as checks that could not finish and do not request an AI assessment on their own. An offline run must not report "No warning signs found" without adding that lookups were switched off, and signs that depend on lookups, such as registration dates, are absent rather than reassuring.

Evidence already inside the email, such as the receiving server's authentication results, is still used offline. Replaying recorded lookups is kept for benchmarks and tests and is not what `--offline` means.
