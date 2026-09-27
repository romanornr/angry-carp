# CSS visibility inspection in established mail filters

Reviewed on 2026-09-27 by reading the clean local Rspamd and SpamAssassin checkouts. Rspamd is pinned to `763b21fbd5691ffca33cadd4de5c4394910d6a03`; SpamAssassin is pinned to `ee5a7396bbac49c6b2d116747e352523a98e73e6`. This is source review, not an execution comparison. It extends the [HTML extraction review](rspamd-html-text-port-review.md).

The useful first increment for Angry Carp is evidence about declared hiding styles. Full computed visibility requires substantially more machinery than a predicate over an element's `style` attribute. The reviewed filters approximate visibility for filtering; their output does not establish what every mail client displays.

## Rspamd resolves styles before extracting text

Rspamd's [`html.cxx`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L3125-L3300) first builds the HTML tree and accumulates stylesheets. Closing a `style` element invokes `parse_css`, subject to `allow_css`. After parsing HTML, a preorder traversal performs the following work for each tag:

1. `css_style_sheet::check_tag_block` collects matching stylesheet rules and compiles them into a block.
2. `html_block::set_block` merges stylesheet values without replacing values whose masks indicate explicit local assignments.
3. `resolve_sizes` resolves newly introduced relative sizes against the already processed parent.
4. Missing display values receive defaults based on the tag.
5. `compute_visibility` derives a visibility mask.
6. `propagate_block` passes inherited values to child blocks before traversal reaches those children.

Only then does the text walker populate visible and invisible buffers. Copying that final walker or predicate without this preparation does not preserve Rspamd's results.

[`css_style_sheet::impl`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/css/css.cxx#L34-L235) stores selector buckets indexed by tag, class, and ID, plus a universal bucket. A `selector_entry` holds the selector, declarations, source order, and specificity. Lookup checks the remaining selector conditions against the tag tree. It sorts matches by specificity and source order, then compiles the winner and fills unset values from later entries. Scratch vectors and a visited-class set avoid repeated allocations and duplicate class-bucket visits.

[`html_block`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html_block.hxx#L130-L365) distinguishes unset, inherited, and explicit values with masks. A hidden display ancestor forces hidden display on descendants. Relative sizes use negative values for percentages and resolve against parent sizes or defaults. These representation choices are important to fidelity. A single inherited `hidden` boolean loses the distinction between `display:none` and `font-size:0`, whose child can restore a readable font size.

## The visibility predicate depends on compiled CSS

[`css_declarations_block::compile_into`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/css/css_rule.cxx#L519-L686) translates parsed declarations into an `html_block`. It handles display, visibility, opacity, font size, colors, dimensions, overflow, positioning, clipping, and selected shorthand values. It clamps dimensions with maximum dimensions. Opacity below `0.1` becomes hidden display for descendant propagation. Large negative positioning or text indentation and recognized zero-area clipping also become hidden display.

`compute_visibility` then checks hidden display, absolute font sizes from zero through three pixels, zero dimensions with hidden overflow, foreground alpha, and foreground/background color similarity. Transparent text has a separate mask. The color comparison uses weighted RGB differences, not a browser layout operation. A TypeScript translation of this function is technically possible, but it needs the same compiled block values and masks to be a faithful port.

Rspamd's own representation also has approximations. `compile_into` maps both CSS visibility and display into the same display field. This is a reason to describe the result as a filter heuristic, not a complete CSS implementation. The [HTML tests](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/test/lua/unit/html.lua#L129-L460) are useful behavioral precedents for parent hiding, restored child font sizes, stylesheet specificity, source order, and complex selector matching.

## Bounds, errors, ownership, and repeated analysis

Rspamd bounds work before and during stylesheet matching:

- [`css_parser`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/css/css_parser.cxx#L195-L237) limits recursive parsing to 20 levels and token allocation to 131,072 tokens. Token exhaustion records `PARSE_ERROR_TOO_LARGE` and produces an end-of-input token so consumers unwind.
- `css_style_sheet::add_selector_rule` stops adding selectors after 4,096 entries.
- [`css_match_budget`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/css/css_selector.hxx#L40-L61) shares 4,194,304 work units across selectors and elements of a document. It charges tree steps and scanned attribute bytes. Exhaustion disables further stylesheet matching without disabling HTML parsing or inline styles.
- `check_tag_block` returns null if the shared budget reaches zero, rather than applying a partially collected cascade. Null also represents no matching block, so this API alone does not distinguish exhaustion from absence.

[`parse_css`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/css/css_parser.cxx#L831-L880) returns an expected stylesheet or structured parse error. It unescapes or lowercases input before consuming tokens. Inline `parse_css_declaration` returns a compiled block or null. The HTML caller logs fatal stylesheet parse failures and continues HTML processing. Angry Carp must retain an explicit coverage gap when a limit or parse failure prevents a visibility conclusion.

The stylesheet owns selectors through `unique_ptr`, shares declarations and stylesheet objects through smart pointers, and allocates compiled blocks in the message memory pool. The reviewed path contains mutable lookup scratch space and a shared document work budget, with no locking around either. It is designed around message-owned processing, not concurrent use of the same stylesheet object. Reusing that object for another analysis also reuses its depleted budget. A TypeScript implementation should create fresh per-call state, making repeated extraction deterministic without locks or a shared cache.

## SpamAssassin uses a smaller approximation

[`Mail::SpamAssassin::HTML`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/HTML.pm#L112-L151) installs HTML parser callbacks for document start, tags, text, and document end. `html_start` initializes a style stack with black foreground, white background, and 16-pixel text. `html_end` deletes that stack. Tag handlers push a copy of the current style and unwind it on closing tags.

[`text_style`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/HTML.pm#L629-L786) splits inline styles on semicolons, strips trailing `!important`, parses selected colors and sizes, and stores other declarations as `style_` fields. Color and size failures are caught with Perl `eval` and become result flags. This `eval` catches Perl exceptions; it does not execute email JavaScript. The implementation also blends colors against inherited backgrounds.

[`html_font_invisible`](https://github.com/apache/spamassassin/blob/ee5a7396bbac49c6b2d116747e352523a98e73e6/lib/Mail/SpamAssassin/HTML.pm#L920-L982) checks small fonts, hidden display or visibility, zero-scale transforms, large negative absolute or fixed positions, and low color contrast. Its font threshold is less than eight pixels, unlike Rspamd's three-pixel threshold. These are different policies, so neither threshold is a universal rule for phishing.

The inline-style path is smaller than Rspamd's cascade. A translation would still inherit its approximations, including semicolon splitting and discarded importance information. It would also need the style-stack lifecycle and color implementation. Copying this predicate alone does not provide stylesheet selector resolution.

## Recommended increment and port boundary

Keep Angry Carp's existing parse5 traversal and retain all decoded body text for Unicode inspection. Hidden preheaders can contain legitimate content or attack evidence. A CSS result must not silently delete that evidence.

Add bounded observations of explicit hiding declarations, with element provenance and a clear label such as declared style evidence. Preserve the unresolved-style coverage gap. Do not label declarations as computed visibility, prove that a browser hides an element, or treat a common hidden preheader as a phishing verdict. A stylesheet can override a declaration, and unsupported syntax can change its meaning.

Use an established CSS tokenizer or parser if interpreting declarations. A new semicolon-splitting parser would copy SpamAssassin's compromises without its surrounding tests. If the first implementation recognizes only a strict declaration subset, document unsupported syntax and return unknown coverage rather than silently assuming visibility. Keep unknown, declared hiding, and resolved visibility distinct in types if more than one is exposed.

A concrete first subset is declarations of `display:none`, `visibility:hidden` or `collapse`, and zero opacity. Record declaration presence, even if another declaration overrides it. Avoid implying that a declaration won the cascade. Parse failure, raw unparsed nodes, CSS variables, and unsupported escaped identifiers require explicit uncertainty. Entity decoding belongs to the HTML parser and must not run again in the CSS inspector.

Acceptance cases should cover ordinary hidden preheaders, comments, mixed case, escaped identifiers, duplicate declarations with `!important`, malformed declarations, entity-decoded attributes, repeated calls, and result caps. A style element must remain unresolved when only inline declarations are inspected. Hidden-style observations alone must not become a phishing verdict.

A later full filter-style visibility port would need selector parsing, specificity and source order, declaration precedence, inherited values, size resolution, visibility masks, error reporting, and shared work limits. Port its behavioral tests alongside the implementation. Reuse neither upstream's mutable state nor a depleted work budget across calls.

Both reviewed sources carry Apache-2.0 notices. A translated implementation needs applicable copyright and license material, upstream NOTICE handling where applicable, and a modification notice. A GitHub comment should pin the translated function and explain deviations. An independently written declaration observer can cite these precedents, but must not claim to be a 1:1 Rspamd port.

The source-research task changed only this document. Runtime integration is described separately below. No private message data appears in this document.

## Implemented declaration evidence

The first increment uses CSSTree 3.2.1 at commit
`8a6caba481be4cae4b0e8690af643ff8e59271f2`, read from a temporary clone.
Its [DeclarationList parser](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/syntax/node/DeclarationList.js)
walks tokens and recovers through Raw nodes. Its
[Declaration parser](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/syntax/node/Declaration.js)
separates property, value, and important status. The local collector handles
only single identifier or numeric values and decodes escaped identifiers with
CSSTree's `ident.decode`. It never splits declaration strings on semicolons.

`lib/src/css/inspect-hiding-declarations.ts` records fixed hiding labels without
choosing a cascade winner. Input is capped at 16,384 UTF-16 code units. The
collector counts recoverable parse errors and turns thrown parse errors into
a fixed failure reason. It does not retain parser exception text. HTML
extraction retains at most 200 style results and preserves unresolved-style
coverage. All text remains available for Unicode inspection.

This is dependency reuse and an independent evidence collector, not a 1:1
translation of either mail filter's visibility algorithm. Full computed
visibility remains unimplemented. Regression tests exercise escaped names,
comments, duplicates, numeric opacity, malformed input, input limits, and
repeat calls. The dependency was pinned and installed with scripts disabled;
installation reported no known npm audit vulnerabilities.

## CSSTree's parser and TypeScript translation

A follow-up source review inspected the clean CSSTree 3.2.1 checkout at commit `8a6caba481be4cae4b0e8690af643ff8e59271f2`. The [package](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/package.json) contains JavaScript ES modules, so TypeScript can call the original implementation directly. The reviewed integration uses `css-tree` 3.2.1 with separate TypeScript declarations from `@types/css-tree` 3.2.0.

[`tokenize`](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/tokenizer/index.js) scans the source and calls `onToken` with token type, start, and end offsets. Helpers implement CSS numeric, identifier, URL, string, escape, and comment consumption. The code cites CSS Syntax algorithms beside those consumers. It does not execute CSS or fetch a URL.

[`TokenStream`](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/tokenizer/TokenStream.js) packs token types and end offsets into a `Uint32Array`, with 24 bits reserved for offsets. A second array records matching block boundaries. It constructs those boundaries during tokenization and finishes their reverse references afterward. Parser lookahead and recovery can then skip balanced content without repeatedly scanning source substrings. [`adoptBuffer`](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/tokenizer/adopt-buffer.js) reuses sufficiently large arrays, otherwise allocating at least 16,384 entries. Memory allocation follows input length, so callers still need input limits.

[`createParser`](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/parser/create.js#L112-L170) assembles a token stream, configured grammar functions, location map, and error callback into one parser. Its returned `parse` function resets the source and options for each call, selects the requested context, invokes that grammar, and checks that it consumed the input. The [default export](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/parser/index.js) creates this parser once, rather than constructing a fresh parser for every call.

[`DeclarationList`](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/syntax/node/DeclarationList.js) skips whitespace, comments, and semicolons. It parses declarations, at-rules, and nested rules beginning with `&`. Therefore a declaration-list AST does not guarantee that every child is a declaration. A narrow inline-style observer must accept the nodes it understands and leave other nodes unresolved.

[`Declaration`](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/syntax/node/Declaration.js) returns a node with `property`, `value`, and `important`. [`Identifier`](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/syntax/node/Identifier.js) retains consumed spelling. Matching CSS names requires the dedicated [`ident.decode`](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/utils/ident.js) helper when escapes are present. Tokenizing an identifier does not automatically normalize its spelling.

The default AST child collection is [`List`](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/utils/List.js). Each item contains `prev`, `next`, and `data`. The list tracks `head`, `tail`, and active cursors. Cursor updates support mutation during traversal, and released cursors enter a module-level reuse pool. Read-only inspection needs none of that mutation machinery. The parser also supports array children through `list:false`, but using the default representation avoids inventing a second local AST format.

### Recovery and lifecycle

`parseWithFallback` records the starting token index, attempts a grammar consumer, and catches failures. It restores the token position, builds a fallback node, and calls `onParseError` with the exception and recovered node. The callback can throw to stop processing. [`parse.js` tests](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/__tests/parse.js#L166-L190) assert that malformed declarations become raw nodes while later declarations survive. They also check the error callback's messages and fallback values. [`list.js` tests](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/__tests/list.js) check linked-list consistency and iteration behavior.

Recoverable parse errors must remain observable. A returned AST is not proof that every declaration parsed successfully. The narrow collector can count callback errors, ignore raw or unsupported nodes, and retain the broader unresolved-style gap. Its outer boundary must also handle a thrown parse error. Parsing alone does not validate every declaration against a property's legal value grammar; CSSTree exposes a separate lexer for that task.

The parser retains mutable source, cursor, options, and buffers between synchronous calls. There are no locks in the reviewed parser path. Ordinary serial calls reset that state, but calling the same `parse` function again inside `onParseError`, `onToken`, or `onComment` can overwrite the outer parse's state. This follows directly from the shared closure in `createParser`. The integration's error callback only increments a local counter, so it does not create that reentrancy problem. Keep callbacks free of recursive parser calls.

No Rspamd-style document work budget appears in the reviewed parser entry point. Token-buffer allocation is proportional to source length, and grammar functions can parse nested structures. An output example cap does not bound parsing work. Keep bounded HTML input and any chosen style-input limit before parsing, and report skipped or failed inspection as incomplete coverage. Do not add a lock to this synchronous collector or reuse mutable evidence across analyses.

### Copy or dependency

A TypeScript translation is possible because the implementation is already JavaScript. A faithful translation would preserve the tokenizer, token stream, configured grammar functions, list behavior, recovery semantics, and tests. Changing the list to arrays, recovery behavior, or parser lifecycle would make it an adaptation rather than a 1:1 translation. A copy would also require ongoing upstream fixes and TypeScript declarations for the grammar configuration and AST variants.

For the current declaration observer, the direct dependency preserves the original parser and avoids that maintenance burden. Keep the policy of which declarations to record in Angry Carp. CSSTree parses CSS; it does not decide that a declaration is phishing or compute the browser's cascade and layout.

The pinned [README lists Svelte, SVGO, and CSSO among users](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/README.md#L31-L40). This review inspected CSSTree itself and does not claim to have reviewed those consumers' implementations. Its [MIT license](https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/LICENSE) requires preservation of its copyright and permission notice in copies or substantial portions. A pinned source comment supports provenance but does not replace that notice.
