# JavaScript detection in established mail filters

Reviewed on 2026-09-27 from the existing temporary clones. Rspamd is pinned to `763b21fbd5691ffca33cadd4de5c4394910d6a03`. Apache SpamAssassin is pinned to `ee5a7396bbac49c6b2d116747e352523a98e73e6`. These are source snapshots, not a claim about every deployed release. This review reads source and tests. It does not execute email scripts, open message links, or run either complete filter.

The useful precedent is to collect script constructs in their parsed context, then assess the evidence separately. Neither reviewed implementation supports treating the word `javascript` anywhere in an email as proof of executable content or phishing.

## Rspamd distinguishes SVG scripting from ordinary HTML links

The strongest implementation is [`src/lua/lua_svg.cxx`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L274-L380). Its `svg_handler` receives XML scanner callbacks. `start_element` counts attributes whose names begin with `on`, then passes their values to `scan_script`. The SVG and embedded HTML handlers count script elements and external script references. `script_depth_`, an optional depth, controls whether text callbacks inspect script content or collect display text. This is an SVG extractor that also handles HTML inside `foreignObject`, not a general HTML message-body rule.

[`handle_url`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L566-L605) trims leading and trailing ASCII whitespace and controls. It recognizes `javascript:` case-insensitively, increments `javascript_urls`, and scans the suffix. It counts `vbscript:` in the same counter. Animation elements receive a separate check because they can replace a link target after load. Data URIs go through bounded decoding instead of script execution.

`scan_script` uses thirteen keyword hints, including `atob`, `fromCharCode`, `eval`, `document.write`, and `createObjectURL`. [`contains_word`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L248-L289) performs a case-insensitive substring search with ASCII letter, digit, underscore, and dollar-sign boundaries. A dot inside a keyword is literal. This is not JavaScript parsing or deobfuscation. A keyword can occur in a string or comment. Computed property names, escaped identifiers, and concatenated strings can evade it.

### Data, errors, and execution bounds

[`svg_result`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L73-L191) keeps counters, ordered vectors, and sets for deduplication. `script_indicators` preserves discovery order and `indicator_seen` prevents duplicate hints. The native defaults cap indicators at sixteen, URLs at 512, payloads at four, and each payload at 256 KiB. Text has a 1 MiB cap. Some limits return an error, while resource and indicator limits stop adding entries. Those distinctions matter if translated.

The [XML scanner](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_xml_scanner.hxx#L438-L562) decodes entities before passing attribute values to the handler. The SVG configuration selects HTML entity decoding. The scanner also has input, depth, token, attribute, and deadline limits. It rejects DTD internal subsets. This is strict XML handling, so its malformed-input behavior cannot replace a tolerant HTML parser unchanged.

[`lua_svg_extract`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L815-L853) constructs a fresh result, handler, and scanner for each call. Errors return `nil`, a message, and, after parsing starts, a token count. Native owned buffers use `unique_ptr` cleanup. No locks appear in this extraction path. Per-call state is isolated.

The [Lua wrapper](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/lualib/lua_content/svg.lua#L33-L59) adds a per-task document budget, a one-second default deadline, and limits for injected text and payloads. Its [processing path](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/lualib/lua_content/svg.lua#L193-L267) mutates task budgets and injects extracted parts. Repeating that wrapper on the same task is not a pure idempotent operation. Angry Carp can retain fresh per-analysis state without copying the task injection machinery.

[`process_svg_specific`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/rules/content.lua#L130-L207) converts extracted counters into symbols such as `SVG_SCRIPT`, `SVG_DATA_URI`, and `SVG_REDIRECT`. Extraction and scoring remain separate. The [tests](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/test/lua/unit/svg.lua#L53-L165) cover clean drawings, scripts, handlers, data payloads, animation targets, malformed XML, and limits. They also require script content to stay out of extracted display text.

### Two limits of copying the SVG logic

First, edge trimming does not remove tabs or line breaks inside a scheme. An entity-decoded value with a tab between `java` and `script:` does not match this prefix check. A TypeScript implementation that follows URL parsing behavior for internal ASCII tabs and newlines would be an intentional adaptation, not a 1:1 port.

Second, Rspamd's ordinary HTML model declares `js_scheme_links`, but the [counter increment](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L2505-L2570) occurs after successful URL extraction. The reviewed [HTML URL extraction path](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html_url.cxx#L593-L650) requires a host and rejects `PROTOCOL_UNKNOWN`. That counter alone does not establish reliable `javascript:` detection. No dedicated JavaScript rule was found in the reviewed `rules/html.lua`. The clone has no `rules/regexp/html.lua` file.

PDF JavaScript is a separate path. [`process_javascript`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/lualib/lua_content/pdf.lua#L744-L782) normalizes extracted PDF script text onto one line and deduplicates it by hash. It does not prove that arbitrary JavaScript has been unpacked or executed.

## SpamAssassin treats attachments differently from message bodies

[`HTML::html_attributes`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/HTML.pm#L1058-L1090) collects `on*` values and values starting with `javascript:`. Script elements are buffered under their declared MIME type. Typed pseudo-parts let the handler framework distinguish JavaScript from JSON data blocks.

The important control-flow condition is in [`Handler::HTML`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/Handler/HTML.pm#L116-L142). It emits JavaScript pseudo-parts only when the HTML has an attachment disposition or a filename. Inline message-body JavaScript is deliberately dropped by this handler. This is an upstream policy choice based on mail-client sanitization, not evidence that every client is safe. Its [end-to-end tests](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/t/handler_javascript.t#L7-L113) explicitly assert the body-versus-attachment distinction.

[`Handler::JavaScript::handle_javascript`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/Handler/JavaScript.pm#L137-L190) decodes each part, appends it to per-message `script_text`, and extracts quoted HTTP navigation targets. `_extract_uris` recognizes location assignment, `assign`, and `replace` forms. A local `%seen` hash suppresses duplicate targets within that call. It does not resolve variables, concatenation, or arbitrary execution. Since this is regex matching, a matching navigation statement inside a comment can still be collected.

The handler compiles administrator-configured script rules once and scans collected parts later. Invalid rule configuration returns `INVALID_VALUE`; generated rule compilation can fail with `die`. The Perl `eval` here compiles trusted rule infrastructure. It does not execute the message's JavaScript. The reviewed functions have per-message arrays and per-call sets rather than locks. A direct repeat of `handle_javascript` appends again, so this mutation should not be copied into a retryable collector without deduplication or fresh state.

Older [raw-body rules](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/rules/20_html_tests.cf#L56-L76) look for status-bar manipulation and combine a particular XOR `String.fromCharCode` pattern with `document.write`. Their existence is not proof of a useful default alarm: this snapshot assigns [`JS_FROMCHARCODE` a zero score](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/rules/50_scores.cf#L176-L205).

## What to reuse in Angry Carp

A whole-parser translation would import XML semantics, task mutation, and unrelated attachment processing. The smaller useful design is to inspect script constructs during the existing HTML traversal and keep display text separate. Each observation should retain its MIME-part source and construct kind. A detected construct means that active content was supplied, not that a client executed it.

The substring feature from the question has two immediate failures. Ordinary prose about JavaScript triggers it, while an event handler such as `onerror="alert(1)"` need not contain that word. Entity-encoded or control-separated schemes create further gaps. A malformed document needs parser recovery and explicit coverage limits, not an assertion that a keyword search is equivalent to parsing.

Useful behavioral tests include ordinary prose, escaped markup displayed as text, script tags, JSON script data, event handlers, entity-encoded schemes, internal ASCII tabs and newlines, malformed tags, duplicate constructs, and exhausted limits. Obfuscation hints should be tested separately from script presence. Neither source establishes a calibrated phishing verdict for a lone `eval` or `atob` occurrence.

For a genuine small port of Rspamd's matcher, a name such as `rspamd-script-indicators.ts` would state its origin. Preserve `containsWord` and `scanScript` equivalents where their behavior survives. A broader independent HTML collector should keep a descriptive local name and identify the Rspamd influence in its comments. Do not call that collector a 1:1 port.

Both reviewed source families carry Apache-2.0 headers. Any copied or translated implementation needs the applicable copyright and attribution notices, a license copy, a modification notice, and relevant upstream NOTICE material. A GitHub URL alone is insufficient. The [Rspamd header](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L1-L15) and [SpamAssassin header](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/Handler/JavaScript.pm#L1-L16) identify the applicable license. Source comments should link the exact pinned function and list deviations such as HTML parsing, scheme normalization, bounds, or changed scoring scope.

## Implemented increment

`lib/src/javascript/rspamd-script-indicators.ts` now translates the fixed
keyword loop and `contains_word`, retaining ASCII folding and word boundaries.
The thirteen-keyword result is inherently below upstream's default cap of
sixteen. It uses fresh per-call results rather than a mutable SVG result object.
The source header and `lib/licenses/rspamd-Apache-2.0.md` retain attribution.
Behavior tests cover case, boundaries, order, deduplication, and false positives
in comments. They are local regression tests, not execution of Rspamd's suite
or proof of equivalent whole-message scoring.

`inspect-html-script.ts` is an independent parse5 adapter. It inspects elements
before the existing traversal skips script bodies, preserving the separation
from extracted text. HTML entities and URL parser preprocessing intentionally
differ from Rspamd's SVG edge-trimming behavior. Collection is bounded and keeps
only fixed labels. The email layer owns concern policy; the matcher does not.
