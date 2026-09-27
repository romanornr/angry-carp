# How Rspamd turns symbols into a score and an action

Reviewed on 2026-09-27 against the local Rspamd clone at commit `763b21fbd5691ffca33cadd4de5c4394910d6a03`. This is a source reading, including upstream tests. Nothing was executed or benchmarked. The shipped weights themselves are covered in [phishing sign weights](phishing-sign-weights.md).

In Rspamd, a *symbol* is a named result of one check, like `PHISHED_OPENPHISH`. The configuration gives each symbol a *weight*. A check reports a symbol with a multiplier, often 1.0. The symbol's score is the weight times the multiplier. Scores go into a *scan result*, which keeps the total and per-group sums. *Composites* are rules that fire when a boolean expression over symbols matches. They can also remove the score of the symbols they matched. At the end, the total is compared with the *action* thresholds, such as `add header` at 6 and `reject` at 15.

## Short answer for Angry Carp

| Piece | 1:1 TypeScript port possible? | Worth porting? |
| --- | --- | --- |
| Symbol registry, priorities, UCL config | Yes, but it depends on UCL and layered config files | No. Use a typed constant table |
| Symcache (check scheduler) | Not sensibly; it is a scheduler for async checks | No. Keep only "every sign has a weight" as a type rule |
| Score accumulation (`insert_metric_result`) | Yes | Yes, as a reduced pure function |
| Group score caps (`rspamd_check_group_score`) | Yes, about 25 lines | Yes, with an order fix (see below) |
| Action choice (`rspamd_check_action_metric`, score part) | Yes, about 15 lines | Yes. Actions become warning levels |
| Pre-results ("passthrough") | Yes | Partly. Only the "least" floor idea fits |
| Composite expression parser (`expression.c`) | Yes, about 1,000 lines of C | No. There is no config language to parse |
| Composite semantics (remove or keep component scores) | Yes | Yes, as typed rules in TypeScript |
| Grow factor | Yes | No. It is off by default |
| Output shape (`rspamd_scan_result_ucl`) | Yes | Yes, as the model for the result object |

Rspamd is licensed under Apache-2.0. A line-by-line translation is a derivative work and carries its obligations (see [Licence](#licence)).

## 1. Symbols and their weights

### Data structures

A configured symbol is a [`struct rspamd_symbol`][cfg-structs]. It holds `name`, `description`, `score`, and `weight_ptr`, a pointer to the live weight. It also holds `priority`, the main group `gr`, all groups in `groups`, `flags` and `nshots`. A group is a `struct rspamd_symbols_group` with `name`, `description`, its `symbols`, `max_score`, `min_score` and `flags`. Group flags include `ONE_SHOT`, `DISABLED`, `UNGROUPED` and `PUBLIC`. Symbol flags include `IGNORE_METRIC`, `ONEPARAM`, `UNGROUPED`, `DISABLED` and `UNSCORED`.

All symbols live in the `cfg->symbols` hash table. Groups live in `cfg->groups`.

### Registration

[`rspamd_config_add_symbol`][cfg-add-symbol] registers a symbol or updates it. For a new name it calls [`rspamd_config_new_symbol`][cfg-new-symbol]. The rules are:

- A missing score becomes 0. The symbol then gets priority 0 and the `UNSCORED` flag, so any later definition can replace it.
- `nshots` defaults to `cfg->default_max_shots`. That default is [100][cfg-default-shots]. The global `one_shot` option [sets it to 1][cfg-one-shot-mode].
- A symbol without a group goes into `ungrouped`. That group is [never added][cfg-new-symbol] to the symbol's `groups` array, so it has no cap.
- A definition with a lower priority cannot override a higher one. It can still fill an empty description.
- A symbol can belong to several groups. [`rspamd_config_add_symbol_group`][cfg-add-symbol-group] adds more.

Groups are created by [`rspamd_config_new_group`][cfg-new-group] with `max_score` and `min_score` set to NaN, meaning "no cap".

### Where weights come from

The `group` and `symbols` sections of the config are parsed by [`rspamd_rcl_group_handler`][rcl-group] and [`rspamd_rcl_symbol_handler`][rcl-symbol]. A symbol accepts `score` or `weight`, `description`, `priority`, `one_shot`, `any_shot`, `nshots`, `one_param`, `ignore`, `enabled` and extra `groups`. `one_shot` sets `nshots` to 1. `any_shot` sets it to -1, which means no limit. Without an explicit `priority`, the symbol gets the include priority plus one.

The shipped [`groups.conf`][conf-groups] includes each `scores.d/*_group.conf` file. Local files come in at priority 1 and override files at priority 10. For example, the [phishing group][conf-phishing] sets `max_score = 10.0` and gives `PHISHED_OPENPHISH` a weight of 7.0.

### Errors

- A group with a negative `max_score` or a positive `min_score` is [rejected][rcl-group]. So is a non-boolean `one_shot`, `disabled`, `enabled`, `public` or `private`.
- A symbol with a non-numeric `score`, `priority` or `nshots` is [rejected][rcl-symbol].
- A symbol that has a check but no score is marked `SYMBOL_TYPE_SKIPPED` by [`symcache::validate`][symcache-validate]. It logs "has no score registered, skip its check" and the check does not run. The exception is when `unknown_weight` is set. Then that weight is used.

## 2. The symcache and why it matters little here

The symcache schedules checks. It orders them, resolves dependencies and runs async callbacks. For scoring it does three things:

1. [`metric_connect_cb`][symcache-connect] links each configured symbol to its cache item and copies the weight.
2. [`validate`][symcache-validate] skips unscored checks. It also marks negative-weight symbols as `FINE`, so they still run after the reject score is reached.
3. [`check_process_status`][symcache-limit] stops running further checks once the score is above the required score. It also stops on a pre-result.

Angry Carp runs every check on one message and should keep all evidence. Stopping early would drop evidence, so point 3 is unwanted. Point 2 exists only because of point 3. Point 1 becomes a type rule: a `Record` keyed by sign code makes a missing weight a compile error. A runtime skip is not needed.

## 3. The scan result: how scores add up

### Data structures

[`struct rspamd_scan_result`][sr-structs] holds:

- `score`, the total;
- `positive_score`, `negative_score`, `npositive` and `nnegative`;
- `symbols`, a hash from name to `rspamd_symbol_result`;
- `symbols_bloom`, a Bloom filter for fast "not present" lookups;
- `sym_groups`, a hash from group to its running sum;
- `actions_config`, the per-task copy of action thresholds;
- `passthrough_result`, a list of pre-results;
- `name`, NULL for the default result. Named results are "shadow" results.

Each `struct rspamd_symbol_result` holds `score`, `name`, a pointer to the definition `sym`, `nshots`, `flags` and the options. Options are a hash plus a linked list, so they keep insertion order and have no duplicates. The only flag is `RSPAMD_SYMBOL_RESULT_IGNORED`, used when a composite hides a symbol.

[`rspamd_create_metric_result`][sr-create] allocates the result from the task's memory pool. It copies each configured action threshold into `actions_config` [through a callback][sr-actions-cb]. Actions with `NO_THRESHOLD` get a matching result flag.

### Control flow of one insertion

Checks call [`rspamd_task_insert_result_full`][sr-insert-full]. It refuses insertions after the idempotent stage and logs "cannot insert symbol on idempotent phase". It then inserts into every scan result. A Lua callback `symbol_cbref` may filter which shadow results accept the symbol. The real work is in [`insert_metric_result`][sr-insert]:

1. **Bad multipliers.** A NaN or infinite multiplier is [logged and replaced by 0][sr-insert-finite].
2. **Look up the definition.** An [unknown symbol scores 0][sr-insert-lookup]. With the `ENFORCE` flag, it scores 1 × multiplier instead. A known symbol scores `*weight_ptr × multiplier`. If settings forbid the symbol, it is not inserted at all. Every group of the symbol gets a sum entry starting at 0.
3. **Per-message settings.** A `scores` object in the task settings [replaces the weight][sr-insert-settings]: score = override × multiplier.
4. **Repeated symbol.** If the symbol is already present, the [shot limit][sr-insert-shots] is computed. It is 1 for `INSERT_SINGLE` or a one-shot group. Otherwise it is the symbol's `nshots`, or `default_max_shots` for unknown symbols. The option is added in any case.
   - Below the limit, the new score is [added again][sr-insert-diff]. With the default of 100 shots, a symbol reported ten times counts ten times.
   - At the limit, the symbol behaves as single. A stronger score of the same sign replaces the weaker one. The difference is added.
5. **New symbol.** A new result is created. The name goes into the hash and the Bloom filter. The score passes through each group cap. The [positive and negative counters][sr-insert-new] are updated only here.
6. **Group caps.** Both paths call [`rspamd_check_group_score`][sr-group-cap] for each group in turn (details in section 5). A NaN return means "drop". The symbol stays in the result with score 0.

The totals are plain doubles. There is no rounding.

### Other operations

- [`rspamd_task_add_result_option`][sr-option] adds an option string to a symbol. It stops at `cfg->max_opts_len` total bytes, then appends `...` once. `one_param` symbols keep only their first option. [`rspamd_task_option_safe_copy`][sr-option-copy] replaces invalid UTF-8 and non-printable characters with U+FFFD.
- [`rspamd_task_remove_symbol_result`][sr-remove] deletes a symbol and subtracts its score from the total and from its groups. It does not update the positive and negative counters.
- [`rspamd_task_find_symbol_result`][sr-find] checks the Bloom filter first, then the hash. Symbols flagged `IGNORED` are still found.
- [`rspamd_task_result_adjust_grow_factor`][sr-grow] multiplies every positive score by a factor that grows with each positive symbol. It runs after postfilters and only when `grow_factor > 1`. The shipped [`actions.conf`][conf-actions] leaves it commented out.

### Port judgement

A 1:1 port is possible. The mechanics that exist for a server are not worth porting: memory pools, khash, the Bloom filter, shadow results, Lua filters, settings overrides, the idempotent guard and the grow factor. What is worth keeping:

- weight in one table, multiplier from the check;
- one entry per sign with its score, options (in Angry Carp, evidence IDs) and shot count;
- a total and per-group sums.

Angry Carp should default every sign to one shot. The findings list already groups repeated evidence. Rspamd's default of 100 shots would let one repeated link pattern add its weight many times.

Rspamd inserts results one at a time, as checks finish. Angry Carp has the full set of findings at once. A pure function `score(findings, table)` over that set is simpler and easier to test. It is also deterministic (see section 5).

## 4. Actions and how one is chosen

### Data structures

[`struct rspamd_action`][cfg-action-struct] has `action_type`, `flags`, `priority`, `threshold` and `name`. [`enum rspamd_action_type`][cfg-action-enum] lists `reject`, `soft reject`, `rewrite subject`, `add header`, `greylist`, `no action`, plus `custom`, `discard` and `quarantine`. Action flags are `NO_THRESHOLD`, `THRESHOLD_ONLY`, `HAM` and `MILTER`.

Actions are kept in [`rspamd_actions_list`][cfg-actions-list]. It is a vector sorted by threshold, with NaN thresholds first, plus a map by name. At start-up, [all standard actions are created][cfg-actions-defaults] with a NaN threshold. `soft reject`, `greylist` and `no action` get the `HAM` flag.

### Configuration

The shipped [`actions.conf`][conf-actions] sets `reject = 15`, `add_header = 6` and `greylist = 4`. [`rspamd_rcl_actions_handler`][rcl-actions] reads each key:

- `null` disables the action through [`rspamd_config_maybe_disable_action`][cfg-disable-action].
- A number or object goes to [`rspamd_config_set_action_score`][cfg-set-action]. It maps config names like `add_header` to canonical names like `add header`. A higher or equal priority replaces the old value. The list is then re-sorted.
- [`rspamd_config_action_from_ucl`][cfg-action-from-ucl] reads `score` or `threshold`, `flags` and `milter`. An action with no threshold and no `no_threshold` flag is an error. This function **replaces** the action's flags. A plain `greylist = 4` therefore loses its default `HAM` flag. This is an inference from line 2171 and was not tested.

### Choosing the action

[`rspamd_check_action_metric`][sr-check-action] works in two phases.

**Phase 1: pre-results.** A module can set a pre-result with [`rspamd_add_passthrough_result`][sr-passthrough]. Pre-results are sorted by priority, highest first. Disabled actions are skipped.

- A normal pre-result wins at once. If it has a target score, that score replaces the total. For `no action`, the total becomes the lower of the two.
- A `least` pre-result is a floor. It is remembered. Scoring continues.

**Phase 2: score.** The loop [walks actions from the highest threshold down][sr-check-action-score]. It skips disabled actions, NaN thresholds and actions flagged `NO_THRESHOLD` or `HAM`. It picks the action with the highest threshold where `score >= threshold`. The comparison is inclusive. If nothing matches, the result is `no action`.

**Floor adjustment.** If a `least` pre-result was seen and it has a threshold, the score is raised to that threshold when it is lower. The action is then chosen by score as usual. If the `least` action has no threshold, it replaces the score-based action, unless the score-based action is `reject` or `discard`.

`required_score` is reported by [`rspamd_task_get_required_score`][task-required-score]. It is the highest real threshold, usually `reject`. The symcache stop rule uses a strict `score > required_score`. The action choice uses `>=`.

### Port judgement

The score-based choice is small and worth porting. Rspamd's actions map to Angry Carp's levels. The level is the highest one whose threshold is less than or equal to the score. If none applies, the level is "no warning signs". `HAM`, milter and the per-task threshold copy are not needed.

The map's decision that "very likely phishing can come from independent confirmation" resembles a `least` pre-result. Rspamd itself mostly avoids pre-results for this case. It gives such signs a weight at or above the threshold: `PHISHED_OPENPHISH` is [7.0][conf-phishing] against `add_header` at 6. Both options are available to the weights ticket. A floor is explicit and survives group caps. A large weight is simpler but can be reduced by a cap.

## 5. Groups and group score caps

### Semantics

[`rspamd_check_group_score`][sr-group-cap] takes the group's running sum `g` and a proposed score `w`:

- If `g + w >= 0` and the group has a positive `max_score`, the limit is `max_score`.
- If `g + w < 0` and the group has a negative `min_score`, the limit is `-min_score`.
- If `|g|` has already reached the limit and `w` has the same sign as `g`, the symbol is dropped and NaN is returned. It logs "maximum group score ... has been reached, ignoring symbol".
- If `|g + w|` would exceed the limit, `w` is cut down so the sum lands exactly on the limit. It logs "reduce weight of symbol".
- Otherwise `w` is unchanged.

Shipped caps: phishing 10, url_suspect 9, headers 8, subject 6, surbl 12.5, mime_types 10, whitelist 10 ([`scores.d`][conf-phishing]), and senderscore 4, excessqp 2.4, excessb64 3 ([`groups.conf`][conf-groups-caps]). A one-shot group ([`ONE_SHOT`][sr-insert-shots]) limits each of its symbols to one shot.

### Two quirks a port should not copy

**The result depends on order when signs are mixed.** With a cap of 10 and scores +8, +8, −5:

- In the order +8, +8, −5, the second +8 is cut to 2. The group ends at 5.
- In the order −5, +8, +8, the first +8 is kept in full, and the second is cut to 7. The group ends at 10.

This follows from the code above and was worked out by hand. It was not executed. With only positive scores, the group total is always `min(sum, cap)`, but *which* symbol gets cut still depends on order.

**Multi-group symbols can leave partial sums.** In the [new-symbol path][sr-insert-new], each group's sum is updated before the next group is checked. If a later group drops the symbol, the earlier groups already counted it. The total did not. Also, [`remove_symbols`][comp-remove] for composites lowers the total but not the group sums.

### Port judgement

The cap is short and worth porting. It stops a family of related signs, such as several link-deception signs, from adding up past a sensible ceiling. For a deterministic result, compute each group from the whole set at once. Clamp the positive sum and the negative sum of a group separately, or clamp the group total to `[min, max]`. Then share the cut across members in sorted sign-code order. Give each sign one group, or define exactly how several caps combine. Report both the configured weight and the applied score, as Rspamd does with `metric_score` and `score`.

## 6. Composites

### What a composite is

A composite is a named rule in [`composites.conf`][conf-composites]:

```
PHISH_EMOTION {  # description line omitted
  expression = "(PHISHING | DBL_PHISH | PHISHED_OPENPHISH | PHISHED_PHISHTANK) & (SUBJECT_ENDS_QUESTION | SUBJECT_ENDS_EXCLAIM)";
  score = 1.0;
  policy = "leave";
}
```

[`composites_manager::add_composite`][comp-add] parses the expression and registers the composite as an ordinary symbol with [`rspamd_config_add_symbol`][comp-add]. Its default group is `composite` and its shot limit is 1. The score defaults to `unknown_weight`, or 0 if that is unset. The policy is read by [`composite_policy_from_str`][comp-policy]. Composite fields are in [`struct rspamd_composite`][comp-struct]: `str_expr`, `sym`, `expr`, `id`, `policy`, `second_pass` and `disabled`. It also holds Lua `conditions` and `depends_on`.

Errors: a missing expression, an unparsable expression or an unknown policy each log `msg_err_config`. The composite is then dropped, and the rest of the config still loads. `enabled = false` also drops it.

### The expression language

The general parser lives in [`libutil/expression.c`][expr-parse]. It is a shunting-yard parser that builds an n-ary tree. Composites plug in their own atom parser and atom evaluator through [`composite_expr_subr`][comp-subr].

Operators ([`rspamd_expr_str_to_op`][expr-ops]) and their [precedence][expr-prio], from tightest to loosest:

| Precedence | Operators |
| --- | --- |
| 7 | `!`, `not` |
| 6 | `*`, `/` |
| 5 | `+`, `-` |
| 4 | `<`, `>`, `<=`, `>=`, `==`, `!=` |
| 3 | `&`, `&&`, `and` |
| 2 | `\|`, `\|\|`, `or` |

Parsing details:

- A `-` is a binary minus only when a space follows it. `-SYM` is an atom with a prefix ([`rspamd_expr_is_operation`][expr-is-op]).
- A `/` is division only when a number follows it. Otherwise it may start a regular expression.
- A number is read as a constant ("limit") only right after an arithmetic or comparison operator. That allows `A + B + C >= 2`.
- Chains of the same n-ary operator are merged into one node ([`rspamd_ast_add_node`][expr-add-node]).
- Unbalanced braces, missing operands and leftover operands are errors ("Braces mismatch", "no operand", "Operators mismatch").
- The parser re-orders the children of `&` and `|` nodes by cost and hit rate. It never re-orders arithmetic.

Evaluation ([`rspamd_ast_process_node`][expr-process]) works on doubles. `&` and `|` return 0 or 1. `!x` is 1 when `|x| <= DBL_EPSILON`. Arithmetic and comparisons work on atom values ([`rspamd_ast_do_*_op`][expr-ops-eval]). Normally `&` and `|` stop early. Composites pass [`RSPAMD_EXPRESSION_FLAG_NOOPT`][comp-eval-call], so **every atom is evaluated**. This matters for removal: in `A | B`, both A and B are marked if both are present. Upstream [unit tests][expr-tests] cover parsing and evaluation, including `'A * 2.0 + B - C'`.

### Atoms

The [atom parser][comp-atom-parse] reads a name up to one of `[; \t()><!|&\n`. It may take options in brackets: `SYM[opt1, /regex/i]`. The name without its leading non-alphanumeric prefix is `norm_symbol`.

An atom's value comes from [`rspamd_composite_expr_process`][comp-atom-eval] and [`process_single_symbol`][comp-single]:

- A missing symbol is 0.
- A present symbol is its **score**, not 1. A symbol with score 0 becomes 16 × 0.00001, so it still counts as present. `A + B > 5` therefore compares scores, not counts.
- Every bracketed option must match at least one of the symbol's options. A plain option must be equal. A regex option is a search. If one is missing, the atom is 0. An invalid regex is [logged and dropped][comp-atom-parse], which makes the filter looser.
- An atom that names another composite evaluates that composite first, recursively. A "checked" bit guards against cycles. A cycle gives 0.
- `g:NAME` matches any symbol of the group. `g+:NAME` matches only symbols with a positive weight, and `g-:NAME` only negative ones. The value is the largest absolute score among matches. Every match is marked for removal ([`group_process_functor`][comp-group-atom]).
- An optional Lua condition per symbol can veto the atom or return its value.

### What happens when a composite matches

[`composites_foreach_callback`][comp-foreach] skips a composite that is already in the result. Otherwise it evaluates the expression. If `|result| > 0.00001`, it inserts the composite with `rspamd_task_insert_result_full(name, 1.0, NULL, INSERT_SINGLE)`. Its score is therefore its configured weight, and it passes through group caps like any symbol.

### Removing or keeping the component symbols

During evaluation, every matched atom records a removal request through [`process_symbol_removal`][comp-removal-req]. The request depends on the composite's policy:

| Policy (`policy =`) | Remove weight | Hide symbol |
| --- | --- | --- |
| `remove_all` (also `remove`, `default`; the default) | yes | yes |
| `remove_weight` | yes | no |
| `remove_symbol` | no | yes |
| `leave` (also `remove_none`) | no | no |

A prefix on the atom changes that request:

- `~SYM` keeps the symbol visible but still allows weight removal.
- `-SYM` keeps both the symbol and its weight.
- `^SYM` forces removal, even if another composite wants to keep it.

After **all** composites in the pass are evaluated, [`remove_symbols`][comp-remove] settles each symbol:

1. Only requests from composites that matched are counted.
2. A request is ignored if any ancestor of its atom is a `!`. In `!A | B`, A is never removed.
3. The weight is removed only if no counted request wants to keep it. The symbol is hidden only if no counted request wants to keep it. A forced request (`^`) overrides both.
4. Removing the weight subtracts the score from the total and sets the symbol score to 0. Group sums are not changed. Hiding sets `RSPAMD_SYMBOL_RESULT_IGNORED`, so the symbol is left out of the output.

Removal is deferred. All composites in a pass therefore see the original symbols. The [functional tests][comp-tests] and their [config][comp-tests-conf] cover each policy, the prefixes, options, regexes, group atoms and Lua conditions.

### Two passes and the performance layer

[`composites_metric_callback`][comp-metric-cb] runs in the [`COMPOSITES` stage][task-stages], after classifiers. It runs again in `COMPOSITES_POST`, after postfilters. [`process_dependencies`][comp-deps] moves a composite to the second pass if it depends on a postfilter symbol. An inverted index from symbol to composites skips composites that cannot match. Dynamic composite maps build new "generations" that are swapped in atomically. None of this matters for a single in-process pass.

### Port judgement

A 1:1 port of the parser and evaluator is possible. It is roughly 1,000 lines of C, with some hard edges: `-` as prefix or operator, `/` as division or regex, re-ordering, and generations. Angry Carp has no user-editable rule language, so the parser is not worth it. The **semantics** are worth keeping, written as typed TypeScript data:

- a combination has a name, a weight, the signs it requires, optional alternatives, optional excluded signs, and a policy;
- component weights are removed or kept by policy, and "keep" wins unless forced;
- removal is decided after all combinations are evaluated;
- signs under a negation are never removed;
- hidden signs stay in Angry Carp's output with a note such as "counted in combination X", rather than disappearing. That keeps the evidence visible.

The fact that atom values are scores, not booleans, only matters for arithmetic expressions. A typed form with "all of", "any of" and "none of" does not need it.

## 7. How results are exposed

[`rspamd_scan_result_ucl`][proto-ucl] builds the `/checkv2` JSON:

- `is_skipped`, `score`, `required_score`, `action`, and optionally `subject` and `passthrough_module`;
- `thresholds`: each real threshold by action name;
- `symbols`: each symbol not flagged `IGNORED`, built by [`rspamd_metric_symbol_ucl`][proto-symbol] as `name`, `score` (applied), `metric_score` (configured weight), `description` and `options`;
- `groups`, only on request: each group's sum and description ([`rspamd_metric_group_ucl`][proto-group]).

The Lua API gives the same data to rules. [`task:insert_result`][lua-insert] can pass `true` first for `ENFORCE`. It logs "unknown symbol" with a traceback for symbols without a definition. [`task:get_metric_score`][lua-score] returns `{score, required_score}`, and [`task:get_metric_action`][lua-action] returns the action name.

For Angry Carp, the useful shape is the total, the level, the thresholds, and each sign with its applied score, configured weight, group, and evidence IDs. Separating `score` from `metric_score` is what lets a reader see that a cap or a combination changed a sign's contribution.

## Licence

Rspamd is under the [Apache License 2.0][licence]. The reviewed files have Apache-2.0 headers, for example [`scan_result.c`][sr-header] and [`composites.cxx`][comp-header]. A translation of this code is a derivative work. Under the licence, a copy must include the licence text and mark changed files, and a link alone is not enough. Re-implementing the described behaviour in Angry Carp's own design, with a provenance comment, is lower risk. Whether that counts as a derivative work is a legal question this review does not answer. No upstream code was copied during this review.

A provenance comment could look like this:

```ts
// Group cap semantics follow Rspamd's rspamd_check_group_score; this version clamps each group once over all findings, so the result does not depend on insertion order.
// https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L249-L288
```

## Permalinks to cite

All links are pinned to `763b21fbd5691ffca33cadd4de5c4394910d6a03`.

| What | Permalink |
| --- | --- |
| Scan result structs | [src/libmime/scan_result.h#L53-L121][sr-structs] |
| Score accumulation | [src/libmime/scan_result.c#L294-L565][sr-insert] |
| Group cap | [src/libmime/scan_result.c#L249-L288][sr-group-cap] |
| Action choice | [src/libmime/scan_result.c#L904-L1051][sr-check-action] |
| Score-based action loop | [src/libmime/scan_result.c#L986-L1014][sr-check-action-score] |
| Pre-results | [src/libmime/scan_result.c#L180-L247][sr-passthrough] |
| Option handling | [src/libmime/scan_result.c#L768-L858][sr-option] |
| Symbol and group structs | [src/libserver/cfg_file.h#L90-L131][cfg-structs] |
| Action types and flags | [src/libserver/cfg_file.h#L286-L305][cfg-action-enum] |
| Symbol registration | [src/libserver/cfg_utils.cxx#L1747-L1885][cfg-add-symbol] |
| Action list sort | [src/libserver/cfg_utils.cxx#L129-L170][cfg-actions-list] |
| Action parsing | [src/libserver/cfg_utils.cxx#L2093-L2185][cfg-action-from-ucl] |
| Group config parsing | [src/libserver/cfg_rcl.cxx#L412-L542][rcl-group] |
| Symbol config parsing | [src/libserver/cfg_rcl.cxx#L545-L716][rcl-symbol] |
| Composite policies and atoms | [src/libserver/composites/composites.cxx#L234-L245][comp-atom-struct] |
| Composite atom value | [src/libserver/composites/composites.cxx#L653-L770][comp-single] |
| Removal request | [src/libserver/composites/composites.cxx#L516-L592][comp-removal-req] |
| Removal resolution | [src/libserver/composites/composites.cxx#L980-L1069][comp-remove] |
| Composite registration | [src/libserver/composites/composites_manager.cxx#L134-L238][comp-add] |
| Expression parser | [src/libutil/expression.c#L825-L1202][expr-parse] |
| Expression evaluation | [src/libutil/expression.c#L1422-L1563][expr-process] |
| JSON output | [src/libserver/protocol.c#L1319-L1518][proto-ucl-all] |
| Shipped actions | [conf/actions.conf#L17-L19][conf-actions] |

[cfg-structs]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_file.h#L90-L131
[cfg-action-enum]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_file.h#L286-L305
[cfg-action-struct]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_file_private.h#L29-L35
[cfg-add-symbol]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L1747-L1885
[cfg-new-symbol]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L1676-L1743
[cfg-add-symbol-group]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L1888-L1936
[cfg-new-group]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L1166-L1186
[cfg-default-shots]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L97
[cfg-one-shot-mode]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L932-L936
[cfg-actions-list]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L129-L170
[cfg-actions-defaults]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L258-L278
[cfg-action-from-ucl]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L2093-L2185
[cfg-set-action]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L2188-L2268
[cfg-disable-action]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_utils.cxx#L2271-L2302
[rcl-group]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_rcl.cxx#L412-L542
[rcl-symbol]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_rcl.cxx#L545-L716
[rcl-actions]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/cfg_rcl.cxx#L719-L770
[symcache-connect]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/symcache/symcache_impl.cxx#L443-L455
[symcache-validate]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/symcache/symcache_impl.cxx#L1116-L1259
[symcache-limit]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/symcache/symcache_runtime.cxx#L783-L802
[sr-structs]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.h#L53-L121
[sr-header]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L1-L15
[sr-create]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L126-L171
[sr-actions-cb]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L112-L124
[sr-passthrough]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L180-L247
[sr-group-cap]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L249-L288
[sr-insert]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L294-L565
[sr-insert-finite]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L314-L318
[sr-insert-lookup]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L323-L360
[sr-insert-settings]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L362-L381
[sr-insert-shots]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L383-L419
[sr-insert-diff]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L420-L485
[sr-insert-new]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L486-L555
[sr-insert-full]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L567-L670
[sr-option-copy]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L672-L766
[sr-option]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L768-L858
[sr-check-action]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L904-L1051
[sr-check-action-score]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L986-L1014
[sr-find]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L1053-L1077
[sr-remove]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L1079-L1132
[sr-grow]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libmime/scan_result.c#L1173-L1217
[task-stages]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/task.c#L1195-L1282
[task-required-score]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/task.c#L2129-L2150
[comp-header]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L1-L15
[comp-struct]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites_internal.hxx#L37-L78
[comp-subr]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L57-L71
[comp-atom-struct]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L234-L245
[comp-atom-parse]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L261-L514
[comp-removal-req]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L516-L592
[comp-single]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L653-L770
[comp-atom-eval]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L772-L885
[comp-group-atom]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L808-L877
[comp-foreach]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L902-L977
[comp-eval-call]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L955-L956
[comp-remove]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L980-L1069
[comp-metric-cb]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L1074-L1212
[comp-policy]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites_manager.cxx#L33-L54
[comp-add]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites_manager.cxx#L134-L238
[comp-deps]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites_manager.cxx#L496-L678
[comp-tests]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/test/functional/cases/109_composites.robot
[comp-tests-conf]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/test/functional/configs/composites.conf
[expr-prio]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/expression.c#L237-L278
[expr-is-op]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/expression.c#L353-L412
[expr-ops]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/expression.c#L415-L540
[expr-add-node]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/expression.c#L579-L714
[expr-parse]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/expression.c#L825-L1202
[expr-ops-eval]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/expression.c#L1318-L1420
[expr-process]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libutil/expression.c#L1422-L1563
[expr-tests]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/test/lua/unit/expressions.lua#L40-L110
[proto-symbol]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/protocol.c#L1319-L1361
[proto-group]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/protocol.c#L1363-L1379
[proto-ucl]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/protocol.c#L1381-L1518
[proto-ucl-all]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/protocol.c#L1319-L1518
[lua-insert]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_task.c#L2259-L2330
[lua-score]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_task.c#L7421-L7451
[lua-action]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_task.c#L7454-L7481
[conf-actions]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf/actions.conf#L17-L23
[conf-groups]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf/groups.conf
[conf-groups-caps]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf/groups.conf#L43-L119
[conf-phishing]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf/scores.d/phishing_group.conf#L18-L35
[conf-composites]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf/composites.conf#L125-L130
[licence]: https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/LICENSE.md
