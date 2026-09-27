# How SpamAssassin and Sublime rules decide

Researched 2026-09-27 for the verdict map's ticket "Study SpamAssassin's and Sublime's scoring at the source". This note reads the scoring code and rule files at the commits below and compares them with Rspamd. It ends with what a small TypeScript analyzer for one message should adopt, adapt or reject. [Phishing sign weights](phishing-sign-weights.md) already covers which individual signs score high. This note covers the machinery that turns sign hits into a decision.

| Source | Commit | Licence |
| --- | --- | --- |
| [SpamAssassin](https://github.com/apache/spamassassin/tree/d39a7b0a9752821dfba17a024c9a5ebc4311fda0) | `d39a7b0a9752821dfba17a024c9a5ebc4311fda0` | [Apache 2.0](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/LICENSE). The rule files carry the same header. |
| [Sublime rules](https://github.com/sublime-security/sublime-rules/tree/1f95e6d8e2f3153707b451812502741acbb4fe9b) | `1f95e6d8e2f3153707b451812502741acbb4fe9b` | [MIT](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/LICENSE), copyright 2025 Sublime Security |
| [Rspamd](https://github.com/rspamd/rspamd/tree/763b21fbd5691ffca33cadd4de5c4394910d6a03), for comparison | `763b21fbd5691ffca33cadd4de5c4394910d6a03` | Apache 2.0 |

This is a reading of the source, not an execution test. The Sublime repository holds only rule files. The engine that evaluates them is not in it (see [What cannot be verified](#what-cannot-be-verified)), so Sublime's runtime behaviour is taken from its public documentation, fetched on 2026-09-27.

## SpamAssassin

### In one paragraph

Every rule that fires adds its score to one running total. After all rules have run, the total is rounded to three decimals and compared with `required_score` (default 5). A total at or above the threshold is spam. There is no other verdict level inside the scanner. Meta rules combine other rules with boolean or arithmetic expressions. Rules whose names start with `__` score nothing and only feed meta rules. Each rule has four scores, and the one used depends on whether network tests and a learner (Bayes) are available.

### Data structures

Everything lives in two hashes. The configuration object (`Conf`) holds the rules. The per-message status object (`PerMsgStatus`, "pms") holds the results.

In the configuration:

- `scoreset`: an array of four hashes mapping rule name to score, one per score set. `scores` points at the active one ([`set_score_set`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf.pm#L5340-L5350)).
- `tflags`: rule name to a space-separated flag string, such as `net nice noautolearn multiple`.
- `priority`: rule name to an integer. `priorities` counts rules per priority band.
- `meta_tests`: meta rule name to a compiled Perl closure. `meta_dependencies` maps a meta to the rules it reads. `meta_deprules` is the reverse map. `meta_nodeps` lists metas with no inputs.
- `required_score`: the single threshold.

In the per-message status:

- `score`: the running total.
- `test_names_hit`: the list of scored rules that fired, in firing order.
- `subtest_names_hit`: `__` rules that fired. They are logged but not scored.
- `tests_already_hit`: rule name to a hit value. The key's *presence* means "this rule has finished running". A value of 0 means it ran and missed. For ordinary rules a hit is 1, for `multiple` rules the hit count, and for eval rules whatever the eval returned.
- `test_logs`: per rule, its area, description, score and optional evidence messages for the report.
- `rule_errors`: a counter of rules that failed to run.
- `is_spam`: the final boolean.

### Control flow

1. [`check_timed`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/PerMsgStatus.pm#L421-L499) resets `score` to 0. If a learner has become available, it switches to the matching score set. Then it calls the `check_main` plugin hook. The source comment states the design choice: "we do ALL the tests, even if a spam triggers lots of them early on", so that very spammy mail is visible as such.
2. [`check_main`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Plugin/Check.pm#L51-L268) sorts the priority bands in ascending order. For each band it runs head, body, URI, raw-body and full-message tests, regex tests and eval tests separately. After each step it collects finished DNS answers. At the end of each band it runs whichever meta rules have become ready. The loop stops early if the deadline passes or a short-circuit fired.
3. DNS lookups start at priority −100, and net rules default to that band ([`finish_parsing`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf/Parser.pm#L924-L927)). Lookups therefore run in parallel with the local tests.
4. After the loop, a final [`do_meta_tests`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Plugin/Check.pm#L281-L364) call with `finish` set marks every rule that never ran as a miss. This lets all remaining metas resolve.
5. `check_cleanup` builds the report lines from `test_names_hit` and `test_logs` ([`PerMsgStatus.pm` L501-L565](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/PerMsgStatus.pm#L501-L565)). Evidence from rules flagged `nolog` shows as `*REDACTED*`.
6. The score is rounded with `sprintf "%0.3f"`. [`is_spam`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/PerMsgStatus.pm#L911-L915) returns `score >= required_score`.

### How a hit is scored

[`got_hit`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/PerMsgStatus.pm#L3265-L3342) and [`_handle_hit`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/PerMsgStatus.pm#L3153-L3187) do the accounting:

- The score comes from the active score set, unless the caller passes a dynamic `score` (used by plugins such as AWL). A dynamic score is copied into all four sets so the report shows it.
- A rule with score 0 is ignored. [Setting a score to 0 disables a rule](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf.pm#L197-L231), and eval rules with score 0 are skipped before running.
- A rule counts once per message unless it has the `multiple` tflag. For `multiple` rules the hit count grows, but that count only matters to meta rules. The score is still added once.
- Names beginning with `__` are recorded in `subtest_names_hit` and add nothing.
- An undefined or NaN score is refused with a warning.
- Otherwise `score += rule_score`, and the name, area, description and score are saved for the report.

Scores can be negative. For example, [`USER_IN_WELCOMELIST` is −100](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules/60_welcomelist.cf#L64-L67), `DKIM_VALID` is −0.1 and `DMARC_PASS` is −0.001 ([`50_scores.cf` L789-L798](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules/50_scores.cf#L789-L798)). The `nice` tflag marks rules meant to compensate for false positives. A `nice` rule with no configured score gets −1 instead of +1.

### Default scores and where scores come from

[`fix_tests`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf/Parser.pm#L689-L721) gives any rule without a score 1.0, and a rule whose name starts with `T_` (testing) 0.01. A new rule therefore has almost no effect until it has been measured.

The bulk of [`50_scores.cf`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules/50_scores.cf#L27-L34) is generated. Its header says the scores come from mass-checking a corpus with a perceptron, "weighted to produce roughly 1 false positive in 2500 non-spam messages using the default threshold of 5.0". The threshold and the weights are tuned together. A weight means nothing without its threshold.

Sandbox phishing metas show the process at work. [`TVD_PP_PHISH`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rulesrc/sandbox/felicity/70_phishing.cf#L42) (PayPal sender plus a link to an IP address) is scored [0](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules/50_scores.cf#L349) after measurement, which disables it.

### Score sets

The [`score` directive](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf.pm#L197-L283) accepts one score or four. A single score is copied to all four sets. Four scores map to these sets:

| Set | Learner (Bayes) | Network tests |
| --- | --- | --- |
| 0 | off | off |
| 1 | off | on |
| 2 | on | off |
| 3 | on | on |

The set is chosen as bit flags: `set |= 1` unless local-only, and `set |= 2` if a learner is active ([`SpamAssassin.pm` L955-L958](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin.pm#L955-L958)). The [Bayes scores](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules/50_scores.cf#L677-L686) are 0 in sets 0 and 1, and `BAYES_99` is 3.8 or 3.5 in the others. `SPF_FAIL` is `0 0.919 0 0.001`, and `DMARC_REJECT` is `0.001 1.797 0.001 1.797`.

The reason is that the threshold stays at 5 in every set. When evidence sources are missing, the remaining rules must carry more weight to reach the same false-positive rate, so each set was tuned separately. Scores are also written in parentheses to *add* to an existing score rather than replace it.

### Meta rules

A [`meta` rule](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf.pm#L3402-L3453) is a boolean or arithmetic expression over other rule names:

- A rule that did not fire is 0. A rule that fired is 1, its hit count (with `multiple`), or its eval return value.
- Operators are `&& || ! + - * / < > == <= >=` and parentheses. There is no XOR and there are no functions.
- `rules_matching(__FOO_*)` expands a glob into a sum of rule names. `rules_matching(__FOO_*) >= 2` is SpamAssassin's "N of M".
- A meta hits when its expression is non-zero. Its value can feed other metas.

A phishing example from the sandbox is [`__EMAIL_PHISH`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rulesrc/sandbox/jhardin/20_misc_testing.cf#L1331-L1355): it fires when more than one of about 17 hidden phrase rules hits, and not if too many hit (`__EMAIL_PHISH_MANY`). `ACCT_PHISHING` then subtracts several "messy relay" and "many invisible styles" conditions. Fine-grained parts are hidden, and only the scored combination counts.

Compilation happens in [`compile_meta_rules`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf/Parser.pm#L1053-L1173). A regex lexer tokenises the expression. Each rule name becomes `($_[1]->{'NAME'}||0)`, and the result is `eval`-compiled into a Perl closure. Before that, [`is_meta_valid`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf/Parser.pm#L1481-L1532) rejects Perl sigils and unknown tokens. It then test-evaluates the expression with every name replaced by 0 to catch syntax errors.

Dependencies are resolved at load time and again at run time:

- At load time, metas are sorted by dependency count, and resolvable metas are repeatedly removed. A cycle leaves some behind. Those are excluded with a lint warning and compiled as `sub { 0 }`, which never fires.
- An undefined dependency is only a debug message. It evaluates as 0 forever, so a misspelled sub-rule silently weakens a meta.
- [`fix_priorities`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf/Parser.pm#L1175-L1208) pulls a dependency's priority down to its meta's priority, so inputs run no later than the meta. [`fix_tflags`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf/Parser.pm#L1210-L1227) makes a meta inherit `net` from any network dependency.
- At run time, `do_meta_tests` uses a work queue. A meta runs only when every dependency is present in `tests_already_hit`. When it resolves, only metas that depend on it are queued.
- Asynchronous rules (DNS) stay absent until [`rule_ready`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/PerMsgStatus.pm#L3358-L3376) or `got_hit` marks them. Metas that depend on them therefore wait instead of treating "not yet known" as "missed". Only the final `finish` pass turns unknown into a miss.

### tflags and priority

[tflags](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf.pm#L3507-L3626) change bookkeeping, not the arithmetic:

| Flag | Effect |
| --- | --- |
| `net` | A network rule. It defaults to priority −100 and is excluded from mass checks. |
| `nice` | Meant to be negative. The default score becomes −1. |
| `learn`, `userconf` | Needs training or user configuration. |
| `noautolearn`, `autolearn_force` | How the hit counts towards Bayes auto-learning thresholds. |
| `multiple`, `maxhits=N` | Count repeated matches, for meta rules. |
| `noawl` | Stop the AWL plugin from adjusting the score. |
| `nolog` | Hide the rule's evidence in reports. |

[`priority`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf.pm#L3630-L3653) only orders execution, lowest first, with default 0. Order matters for two reasons: DNS starts at −100, and short-circuiting can skip everything after a decisive rule.

The [Shortcircuit plugin](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Plugin/Shortcircuit.pm#L256-L315) is loaded, but its rules are commented out in the shipped `local.cf`. A shortcircuit rule has one of three types:

- `on` stops further tests and keeps the rule's own score.
- `spam` or `ham` stops further tests and replaces the score with `shortcircuit_spam_score` (100) or `shortcircuit_ham_score` (−100).

Optional `shortcircuit_min_ham_score` and `shortcircuit_max_spam_score` stop scanning once the running total crosses them. Welcomelist and blocklist rules get priorities from −1000 to −900 in [`60_shortcircuit.cf`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules/60_shortcircuit.cf#L30-L41), so they can decide before any network lookup. A short-circuit also turns off auto-learning.

### Trusted senders and authentication

SpamAssassin has no "trusted brand domain" concept inside individual rules. Trust is expressed as large negative scores:

- `welcomelist_from` (−100) trusts the From address alone. [The documentation](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf.pm#L292-L302) advises against it because the address is "routinely and easily forged by spammers and phish senders".
- [`welcomelist_auth`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Conf.pm#L641-L672) trusts the address only after SPF or DKIM authorises it. `USER_IN_SPF_WELCOMELIST` and `USER_IN_DKIM_WELCOMELIST` are −100.
- The shipped default list (`def_welcomelist_auth`) scores lower, at −15 for [`USER_IN_DEF_WELCOMELIST`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules/60_welcomelist.cf#L93) and −7.5 for the SPF and DKIM variants. The documentation says this is "because these are often targets for spammer spoofing".
- DMARC results are ordinary rules with small scores and [priority 500](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules/25_dmarc.cf#L29-L60), so they run late. A DMARC pass is worth −0.001.

### Error handling

- An eval rule that throws [is caught](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Plugin/Check.pm#L1195-L1202). Its result becomes 0 and [`handle_eval_rule_errors`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/PerMsgStatus.pm#L3090-L3094) warns and increments `rule_errors`. An unknown eval function also increments the counter. **A failed rule looks exactly like a rule that did not fire** in the score and the verdict. The count is visible only in logs.
- Exceeding the deadline stops the priority loop and adds [`TIME_LIMIT_EXCEEDED`](https://github.com/apache/spamassassin/blob/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/lib/Mail/SpamAssassin/Plugin/Check.pm#L207-L210) at 0.001. The incompleteness appears in the hit list but barely moves the score.
- Configuration errors are lint warnings. A broken meta is excluded, and the rest of the rule set still loads.

## Sublime rules

### In one paragraph

Each Sublime detection rule is a YAML file whose `source` is one boolean MQL expression over a parsed message. When the expression is true, the rule "flags" the message. A rule carries a `severity` (`low`, `medium`, `high`, `critical`) and descriptive lists. It has no score. Nothing in the repository adds rules together. Combination happens *inside* a rule with `and`, `or`, `not` and `N of (...)`, plus negations for trusted senders and known-good sender history. Across rules, aggregation is left to the platform. Automations can count the flagged rules, and a closed machine-learning "Attack Score" gives the verdict.

### Rule file structure

The [YAML format](https://docs.sublime.security/docs/yaml-files.md) requires `name`, `description`, `type` and `source`. Optional fields are `id` (a UUID, generated from a hash of the file name when absent), `severity` ("criticality of a triggered rule"), `references`, `authors`, `tags`, `false_positives`, `attack_types`, `tactics_and_techniques` and `detection_methods`. The last three use fixed vocabularies. Examples are `Credential Phishing`, `Impersonation: Brand` and `Sender analysis`.

All 1,271 files in `detection-rules/` have `type: "rule"` and a severity:

| Severity | Rules | Use `N of` | Mean detection methods |
| --- | --- | --- | --- |
| critical | 7 | 0 | 2.6 |
| high | 402 | 48 | 3.4 |
| medium | 745 | 94 | 3.0 |
| low | 117 | 10 | 2.5 |

High rules draw on more kinds of evidence on average than medium or low ones. That fits the finding in [phishing sign weights](phishing-sign-weights.md) that high severity mostly goes to cross-category combinations. Six of the seven critical rules are known-CVE exploit signatures, such as [CVE-2024-21413 in a link](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/detection-rules/link_cve_2024-21413.yml). These are narrow patterns that practically never occur in legitimate mail, so severity follows the false-alarm risk rather than the number of conditions.

Three other rule families sit beside the detection rules:

- [`insights/`](https://github.com/sublime-security/sublime-rules/tree/1f95e6d8e2f3153707b451812502741acbb4fe9b/insights) holds 133 `type: "query"` files. They *return values* rather than true or false; [HTML smuggling](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/insights/attachments/html_smuggling.yml), for example, returns the offending file names. Their severities include `informational`. They are displayed evidence, not verdicts.
- [`exclusions/`](https://github.com/sublime-security/sublime-rules/tree/1f95e6d8e2f3153707b451812502741acbb4fe9b/exclusions) holds 10 phishing-simulation vendors, such as [KnowBe4](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/exclusions/knowbe4_phishing_simulation.yml). [The documentation](https://docs.sublime.security/docs/exclusions.md) says exclusions run *before* detection rules, and a global exclusion stops every rule and automation. Exclusions may not call enrichment functions.
- [`automations/`](https://github.com/sublime-security/sublime-rules/tree/1f95e6d8e2f3153707b451812502741acbb4fe9b/automations) holds `triage_rule` files that act on flagged messages (see below).

### How conditions combine

MQL has `and`, `or` and `not`, with `not` binding tighter than `and`, and `and` tighter than `or`. It also has `X of (a, b, ...)`, which is true when at least X terms are true. [The syntax page](https://docs.sublime.security/docs/syntax.md) says `1 of` equals `or`, "all of" equals `and`, and X must be between 1 and the number of terms. Collection functions (`any`, `all`, `filter`, `map`, `length`) handle lists such as links and attachments. `$name` refers to a shared list such as `$free_file_hosts`.

A typical high-severity rule, [Microsoft quarantine-release impersonation](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/detection-rules/impersonation_microsoft_quarantine_release_in_body.yml#L5-L51), is a conjunction of four parts:

1. Evidence of the lure: only image attachments, one of which is a Microsoft logo (computer vision) with almost no OCR text.
2. `3 of` seven body keywords.
3. The sender is not a Microsoft domain.
4. Exceptions: not a DMARC-passing high-trust sender, `not profile.by_sender().solicited` and `not profile.by_sender().any_messages_benign`.

`N of` appears in 152 rules. `3 of` (72), `2 of` (67) and `4 of` (53) are the most common forms.

### Trusted-sender and DMARC exceptions

385 rules reference `$high_trust_sender_root_domains`, and 308 carry the comment "negate highly trusted sender domains unless they fail DMARC authentication". Two equivalent forms dominate:

- 345 rules: `not (sender.email.domain.root_domain in $high_trust_sender_root_domains and coalesce(headers.auth_summary.dmarc.pass, false))` ([example](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/detection-rules/impersonation_microsoft_quarantine_release_in_body.yml#L45-L49))
- 12 rules: `(in list and not coalesce(dmarc.pass, false)) or not in list` ([example](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/detection-rules/attachment_small_html_recipient_address.yml#L82-L88))

[`coalesce`](https://docs.sublime.security/docs/functions.md) returns its first non-null argument. A *missing* DMARC result therefore counts as "not passed", the exception does not apply, and the rule can still fire. The exception is granted only on positive evidence.

The exception removes the rule entirely rather than lowering its severity. It says "this sender is who it claims", not "this content is safe". Some brand rules add a second guard. [TD impersonation](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/detection-rules/brand_impersonation_td.yml#L88-L97) still fires on a known sender whose SPF or DMARC fails.

Other common negations use organisational history the platform keeps per sender. `profile.by_sender()` appears in 290 rules; the most frequent fields are `any_messages_benign` (233), `solicited` (183) and `any_messages_malicious_or_spam` (167). 607 rules call `ml.*` enrichment, such as the NLU classifier, logo detection or link analysis.

### How multiple matching rules are presented

The rules repository does not aggregate. According to the [automations documentation](https://docs.sublime.security/docs/automations.md):

- Automations run when a message is flagged or reported. They can read `triage.flagged_rules`, which lists every detection rule that matched any message in the group, each with its `name`, `severity`, `attack_types`, `tactics_and_techniques`, `detection_methods`, `tags` and feed.
- An example automation quarantines when `length(triage.flagged_rules) > 3`. A rule count is the only cross-rule arithmetic shown.
- The shipped [remediation automation](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/automations/remediate_malicious_messages.yml) does not use severity or rule count. It quarantines when `ml.attack_score().verdict == "malicious"`.

[Attack Score](https://docs.sublime.security/docs/attack-score.md) runs after a rule flags a message, or after a user report. It is an ML model over "hundreds of signals written in MQL". It returns a verdict (`malicious`, `spam`, `graymail`, `suspicious`, `unknown`, `error`, `likely_benign`), the top 2–5 signals, and a raw score from 0 to 100. The `error` verdict is explicit: "an underlying signal critical to calculating Attack Score failed to run".

[Message groups](https://docs.sublime.security/docs/message-groups.md) merge similar messages across recipients so that one campaign produces one alert.

Two layers decide, then. Detection rules decide *whether* to look, severity ranks them for display, and a separate model gives the verdict.

### Error handling

The repository validates rules in CI by posting them to a remote service, `play.sublime.security/v1/rules/bulk_validate` ([`rule-validate.yml` L318](https://github.com/sublime-security/sublime-rules/blob/1f95e6d8e2f3153707b451812502741acbb4fe9b/.github/workflows/rule-validate.yml#L318)). Only diagnostics with severity `error` fail the build. Inside rules, missing data is handled explicitly with `coalesce` and null-aware functions. For example, `length` of a null array is 0 but `length` of a null string is null ([functions](https://docs.sublime.security/docs/functions.md)). How `and` and `or` treat a null operand is not stated in the pages read.

### What cannot be verified

- The MQL evaluator, the message data model builder, the enrichment functions (`ml.*`, `profile.*`, `file.explode`), the Attack Score model and the grouping algorithm are not in this repository. Their behaviour comes from documentation only. The Sublime platform's own source and licence were not examined.
- The contents of `$high_trust_sender_root_domains` and other platform lists are not in the repository.
- Whether severity feeds Attack Score cannot be seen.

## Comparison with Rspamd

Rspamd details come from [phishing sign weights](phishing-sign-weights.md) and a spot check of the same commit. The full Rspamd study is ticket 01.

| Question | Rspamd | SpamAssassin | Sublime rules |
| --- | --- | --- | --- |
| Unit of evidence | Symbol with a weight | Rule with a score (four score sets) | Rule with a severity; no score |
| Combination | Sum of weights, plus composites | Sum of scores, plus meta expressions | Inside one rule: `and`/`or`/`not`/`N of` |
| Decision | Several [action thresholds](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf/actions.conf#L17-L19): greylist 4, add header 6, reject 15 | One threshold, `required_score` 5 | Rule flags or not. The verdict comes from a closed ML model. |
| Combination parts double-counting | Composites remove the parts' symbol and/or weight by [policy or per-atom `~ - ^`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L535-L570) | Parts named `__` score 0; scored parts still count | Not applicable |
| Capping correlated signs | Group [`max_score`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf/groups.conf#L42-L46) | None; tuned away by the perceptron | Not applicable |
| Trusted sender | Negative symbols, and multimap welcomelists | Large negative welcomelist scores; `_auth` variants require SPF or DKIM | Per-rule negation, only with a positive DMARC pass |
| Missing inputs | Symbol absent | Separate score sets; async rules wait, then count as missed | `coalesce` and explicit null checks |
| Rule failure | (ticket 01) | Counted in logs, scored as a miss | Attack Score has an `error` verdict |
| Weight provenance | Hand-tuned defaults | Perceptron on a corpus with a stated false-positive target; `T_` rules get 0.01 | Severity set by the author |

## What Angry Carp should adopt, adapt or reject

Angry Carp analyses one message at a time, in TypeScript, without mailbox history, Bayes or a shared corpus. Its [verdict map](../../.scratch/planning/verdict/map.md) wants named warning levels, a stated source for every weight, and a benchmark run later. With that in mind:

### Adopt

1. **One additive score, compared at the end.** Both scoring engines sum per-sign weights and compare the total with thresholds after *every* sign has run. SpamAssassin runs all tests deliberately rather than stopping early. This is simple, explainable and deterministic. Round the total to a fixed precision before comparing, as SpamAssassin does with three decimals, or keep weights in integer tenths, so floating-point sums never flip a level.
2. **A sign fires once per message and keeps all its instances as evidence.** This is SpamAssassin's default, without `multiple`. Five deceptive links are one sign with five evidence items, not five times the weight. Instance counts remain available to combinations.
3. **A report line per fired sign.** Record name, weight, plain description and evidence, like SpamAssassin's `test_logs` and Sublime's rule metadata. Sort by weight for display. SpamAssassin sorts by name, which is less useful to a reader.
4. **"N of" as a combination primitive**, from Sublime and SpamAssassin's `rules_matching() >= N`. It is the natural form for "at least two independent kinds of evidence".
5. **Conditional sender exceptions granted only on positive evidence**, like Sublime's `coalesce(dmarc.pass, false)`. A missing or unparsable authentication result must never grant an exception. Scope such exceptions to *sender-identity* signs, such as brand or display-name impersonation. Never apply them to link or content tricks: the Case 2 email passed DMARC from Google and carried the attack in its link.
6. **A probation weight for unmeasured signs.** SpamAssassin gives `T_` rules 0.01, and its generated scores state their false-positive target. Every sign should carry a weight source (borrowed from Rspamd, borrowed from SpamAssassin, our estimate, or benchmark), and a new sign can ship visible but near-weightless until measured. This matches the map's decision that every sign has a slot with name, weight and weight source.

### Adapt

1. **Meta rules become typed combination signs, not an expression language.** SpamAssassin compiles strings into Perl with `eval`, guarded by regex validation, and silently treats an unknown sub-rule name as 0 forever. In TypeScript, declare a combination as data (`all`, `any`, `atLeast(n, ...)`, `not`) over sign identifiers that the type checker verifies. A misspelt part then fails to compile instead of silently never firing. Keep SpamAssassin's convention that a combination's *parts* can be weightless (the `__` idea), so a combination does not double-count the parts it is built from. That is simpler than Rspamd's composite removal policies (`~`, `-`, `^`) and gives the same protection.
2. **Several named levels, not one threshold.** SpamAssassin has one threshold, so its verdict is binary. Rspamd's multiple action thresholds fit the map's four levels better. Add Sublime's lesson from its critical rules: a few signs are decisive because they practically never appear in legitimate mail, such as a known-phishing list hit or an exploit signature. Model that as a sign that sets a minimum level. SpamAssassin's shortcircuit `spam` mode (score forced to 100) does the same thing more crudely. The map already allows "very likely phishing" from independent confirmation.
3. **Score sets become coverage, not re-weighting.** SpamAssassin re-tunes every weight for each combination of available inputs, which needs a large corpus per set. Angry Carp cannot tune four sets. It should keep one weight table and record which inputs were unavailable: no DMARC result, no list lookup, no parsed HTML. Output then says "these checks did not run" instead of silently scoring lower. SpamAssassin's own treatment of unready async rules ("not known yet" differs from "missed") is the part worth keeping.
4. **Failures are explicit coverage gaps, not misses.** SpamAssassin scores a crashed rule as a miss and counts it only in logs. Sublime's Attack Score has an explicit `error` verdict. Angry Carp should follow Sublime here: a sign that failed or hit a limit appears in the output as incomplete coverage, and the level wording should say the result may be understated. The [Rspamd HTML review](rspamd-html-text-port-review.md) reached the same conclusion for traversal limits.
5. **Sublime rule bodies as sources of sign definitions, not rules to port.** Its condition lists (keywords, `3 of` groupings, brand domain sets, suspicious TLD and free-host lists) are MIT-licensed and useful. But 290 rules depend on `profile.by_sender()` sender history and 607 on closed `ml.*` enrichment. Their severities assume those gates hold. A copied rule without its "unsolicited, no benign history" negation would alarm far more often than its severity suggests. Record that dependency when borrowing.

### Reject

1. **A 1:1 port of either engine.** SpamAssassin's machinery exists for problems Angry Carp does not have. Priority bands, dependency priority repair and short-circuiting manage DNS latency and CPU across many messages. Perl `eval` compilation is for speed. Bayes and AWL add learned, stateful score changes. Sublime's engine is not available, and its rules need a data model and enrichment that Angry Carp does not have.
2. **Large negative "trust" scores.** SpamAssassin's −100 welcomelist, and small bonuses such as `DKIM_VALID` −0.1, let an authenticated sender cancel content evidence. SpamAssassin's own documentation warns that unauthenticated welcomelisting is routinely forged. Angry Carp's real cases include genuine infrastructure carrying the attack. Trust should *disable specific sender-identity signs* (Sublime's shape), not subtract from the total.
3. **Priority and short-circuit evaluation.** A single-message local analyzer is cheap to run completely. Stopping early would hide evidence the report and the AI assessment need.
4. **Severity without a score as the only output.** Sublime can rely on a separate ML verdict and cross-message grouping. Angry Carp's warning level must be explainable from the fired signs alone, so it needs the additive score as well as any severity-like "decisive sign" floor.
5. **Borrowing SpamAssassin weights at face value.** They were tuned jointly against a threshold of 5, a specific score set and a spam corpus (about 1 false positive in 2,500 at 5.0). Phishing rules there rarely reach 5 alone. Rspamd's weights are the better starting point, as [phishing sign weights](phishing-sign-weights.md) concluded. SpamAssassin scores are useful mainly as a second opinion on *relative* strength.
