# How established tools run without the network

Researched 2026-09-27 to design an offline mode for Angry Carp. Today every analysis makes live DNS and registration (RDAP) lookups, which makes benchmarks over hundreds of emails slow, unrepeatable and dependent on domains that no longer exist.

## Findings

- **SpamAssassin `--local` switches off network tests at one place.** The `local_tests_only` option clears the network bit of the active score set, so rules flagged `net` are skipped ([Check.pm L1149-L1152](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Plugin/Check.pm#L1149-L1152)), and the resolver reports DNS as unavailable before any query starts ([Dns.pm L505-L508](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Dns.pm#L505-L508)). It also selects a separate score set tuned for local-only runs ([SpamAssassin.pm L1942-L1946](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin.pm#L1942-L1946)). Skipped network rules get no per-rule result; only a debug log line records that DNS was unavailable.
- **pnpm gates the network before the call and names the failure.** With `--offline`, a missing cached entry raises its own error code, `ERR_PNPM_NO_OFFLINE_META`, distinct from a network failure ([pickPackage.ts](https://github.com/pnpm/pnpm/blob/2b14c742/resolving/npm-resolver/src/pickPackage.ts)).
- **Trivy and osv-scanner separate kinds of network use.** Trivy has separate flags for offline scanning, database updates and version checks ([scan_flags.go](https://github.com/aquasecurity/trivy/blob/57c9cd36/pkg/flag/scan_flags.go)). osv-scanner's `--offline` turns everything off, while `--offline-vulnerabilities` only switches the vulnerability source to a local database ([offline mode](https://google.github.io/osv-scanner/usage/offline-mode/)). At the inspected commit, scan `--offline` sets both offline vulnerabilities and no-resolve, while plugins separately receive a network-disabled switch ([flags.go L14-L19](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/cmd/osv-scanner/internal/helper/flags.go#L14-L19), [getters.go L34-L49](https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/cmd/osv-scanner/internal/helper/getters.go#L34-L49)). Both fall back on a local database, which Angry Carp does not have.
- **Record-and-replay tools make network results repeatable.** undici, the HTTP client behind Node's `fetch`, offers a snapshot agent with record and playback modes that fails when a request has no recording ([undici](https://github.com/nodejs/undici)). Polly.js records HTTP traffic as HAR files ([Polly.js](https://github.com/Netflix/pollyjs)). VCR, vcrpy and nock follow the same idea for tests.

## Network access as a permission

These links point at moving branches and must be pinned to a commit before they are cited in code.

- **Deno denies network access by default.** `--allow-net` grants it, optionally for listed hosts, and every network call checks the permission before it runs. A refused call raises a permission error naming the API and the host ([permissions](https://github.com/denoland/deno/blob/main/runtime/permissions/lib.rs)).
- **Cargo asks one question everywhere.** Each network path calls `network_allowed()`, and a refused request says what tried to go online: "attempting to make an HTTP request, but --offline was specified" ([context](https://github.com/rust-lang/cargo/blob/master/src/cargo/util/context/mod.rs)).
- **pytest-socket blocks sockets and DNS in tests** and raises a named error for each kind of blocked attempt, listing what was allowed ([pytest-socket](https://github.com/miketheman/pytest-socket/blob/50a806914e2fa0d21b7574f13c2ba88a1141c5e9/src/pytest_socket/__init__.py#L22-L56)). It works by replacing Python's global socket functions during a test, which does not fit a per-analysis permission, so Angry Carp takes the idea of a named blocked outcome, not the code.
- **Bazel and Nix sandbox the network at the operating-system level.** A blocked call simply fails without explanation, which suits builds but not an analyzer that must explain its gaps ([Bazel sandbox options](https://github.com/bazelbuild/bazel/blob/master/src/main/java/com/google/devtools/build/lib/sandbox/SandboxOptions.java)).

## Network and threat tools with optional lookups

- **nmap `-n` and tcpdump `-n`** never resolve names and show the raw address instead ([nmap](https://github.com/nmap/nmap/blob/master/nmap_dns.cc), [tcpdump](https://www.tcpdump.org/manpages/tcpdump.1.html)).
- **dnstwist** generates lookalike domains locally and only queries DNS or WHOIS when asked, for example with `--registered` or `--whois` ([dnstwist](https://github.com/elceef/dnstwist)).
- **Wireshark can name hosts from DNS answers already inside the capture** instead of asking a resolver, a way to use evidence already at hand ([name resolution](https://www.wireshark.org/docs/wsug_html_chunked/ChCustPreferencesSection.html)).
- **Zeek and Suricata analyse saved captures offline** with the same output layout as live analysis; only lookup-based enrichment is missing ([Suricata pcap mode](https://docs.suricata.io/en/latest/capture-hardware/pcap-file.html)).

## Applied to Angry Carp

- Network access is a permission passed into the analysis, per kind of lookup: DNS, domain registration and IP registration. It is checked when the analysis plans its lookups, before any request exists. The single network function also requires the lookup kind and the permission as arguments, with no default, so a forgotten path fails to compile rather than going online. A request that still reaches it while denied gets its own non-retried failure reason.
- Offline output keeps the same layout as online output. Domains appear as written, without registration details, and evidence already inside the email, such as the receiving server's authentication results, is still used.
- Each planned lookup gets the result "skipped, reason: offline", like the existing "budget" and "cancelled" skips. Nothing is dropped silently, unlike SpamAssassin: the output states which lookups were switched off, and a run without lookups never claims to be complete.
- For users, offline means no lookups at all. Replaying recorded answers belongs to benchmarks and tests, where recorded DNS and registration answers make runs repeatable.
- Signs that depend on lookups, such as registration dates, simply do not appear offline. The warning level must not read a missing lookup as reassurance.
