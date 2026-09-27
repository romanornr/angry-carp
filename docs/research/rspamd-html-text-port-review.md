# Rspamd HTML text extraction and TypeScript port feasibility

Reviewed on 2026-09-27 against the existing local Rspamd clone at commit `763b21fbd5691ffca33cadd4de5c4394910d6a03`. This is source inspection, including upstream tests, rather than an execution comparison. JavaScript detection has a separate [source review](html-javascript-detection-precedents.md).

The useful design is one bounded traversal that collects text and structural evidence before findings are assigned. A standalone 1:1 translation of Rspamd's text walker would not work with Angry Carp's existing parse5 tree. Its inputs include Rspamd's repaired tag tree, computed CSS blocks, raw byte offsets, URL objects, and memory-pool state. Reusing its design with parse5 is an adaptation.

## Data structures and ownership

[`html_content`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.hxx#L44-L90) owns tags through `vector<unique_ptr<html_tag>>`. Tree links refer to these tags. It holds separate `parsed` and `invisible` strings, a shared CSS stylesheet, and a `rspamd_html_features` record. The [feature record](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html_features.h) counts visible, hidden, and transparent text in bytes. These counts cannot be substituted for Unicode code-point counts or JavaScript string lengths.

[`html_append_tag_content`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L1975-L2245) uses an explicit `vector<append_frame>` for depth-first traversal. Each frame holds a tag, its next child index, raw input position, output-buffer starting offsets, visibility state, and progress flags. This avoids recursive calls for nested attacker-supplied tags.

`first_visible_offset` and `scanned_parsed_offset` avoid rescanning text that a child already inspected. After a child finishes, the parent receives its final input position and first visible position. The stack reserves 128 entries initially. That reservation is a capacity optimization, not a nesting limit.

## Control flow

The walk separates entry, child processing, and completion:

1. `enter_frame` repairs missing closing offsets, handles line-break tags, skips head content, reads CSS visibility, and inserts block margins.
2. Before descending into a child, the loop appends the raw text between the current position and the child's opening tag.
3. `finish_frame` appends the final text segment, adds a margin, checks displayed anchor text against its URL, handles image alternative text, and finalizes offsets.
4. The loop pops the child and advances its parent.

The helper [`html_append_parsed`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L1870-L1950) appends a raw segment, replaces literal NUL bytes, decodes entities with `decode_html_entitles_inplace`, and updates counters. The misspelling in that decoder name is upstream. parse5 text nodes are already decoded, so copying that decoding step would decode some input twice.

Transparent text becomes spaces in `parsed`. Hidden text goes into `invisible`. `calculate_final_tag_offsets` records which buffer a tag's offsets address using `FL_CONTENT_INVISIBLE`. CSS visibility alone cannot identify the buffer. Copying only the visible string would lose evidence relevant to invisible-character stuffing.

## Visibility is more than a hidden attribute

[`html_block::compute_visibility`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html_block.hxx#L265-L355) considers display, small absolute font sizes, clipped zero-size boxes, alpha, and foreground/background color similarity. These are filter heuristics, not proof of how every email client renders a message.

The [HTML unit tests](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/test/lua/unit/html.lua#L129-L260) distinguish inherited `display:none` from a zero-font parent whose child restores a readable font size. They also check transparent-buffer offsets and hidden descendants. A single inherited `hidden` boolean would not preserve these behaviors.

## Bounds, errors, and repeated calls

[`html_tag_alloc`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L149-L166) enforces a [limit of 8,192 tags](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L50). It sets `RSPAMD_HTML_FLAG_TOO_MANY_TAGS` and returns null on exhaustion. Other error evidence includes `RSPAMD_HTML_FLAG_HAS_ZEROS`. The text appender refuses another append if the destination already exceeds the input length. That is not a strict maximum-output-size guarantee because it checks before appending.

The walker repairs offsets and has an assertion that trimming a margin does not cross a frame's starting position. A TypeScript adaptation must retain explicit coverage gaps for limits and malformed input rather than turning incomplete extraction into a clean result.

No locks appear in the reviewed text traversal. Its state belongs to the current parsed message. The walker mutates buffers, counters, tag offsets, and URL flags, so calling it twice on the same object is not an idempotent interface. Angry Carp should continue to create fresh per-call state. Repeated analysis of the same input should produce the same observations without a cache, shared accumulator, or lock.

## Fit with Angry Carp

[`extract-links.ts`](../../lib/src/email-links/extract-links.ts) already has one iterative parse5 traversal, parser diagnostics, node and occurrence limits, quote context, and source locations. It collects anchor text but does not expose general HTML body text to [`observations.ts`](../../lib/src/email-analysis/observations.ts). Adding a second HTML parser would duplicate recovery and provenance handling.

The smallest useful increment is to collect decoded body text in this traversal and feed the existing invisible-character inspector. Inline element boundaries must preserve a split word. Block and quote boundaries must prevent unrelated text from forming a fabricated word. Script, style, and template content require distinct treatment. CSS visibility remains unknown unless separately computed, so extracted text must not be called rendered or visible text.

The output needs distinct text and active-content observations, each with its MIME-part source. Source HTML offsets and offsets in assembled text have different meanings. The type and field names must state which string an offset addresses. Raw script payloads and body text must stay out of the host-only summary.

The current occurrence limit stops the whole traversal. Any extension must preserve that coverage gap or decouple text traversal from link-result retention. A full link list cannot justify claiming complete text or script inspection.

Useful acceptance cases are an invisible character split across inline tags, entity-encoded characters, block separators, quoted text, hidden preheader text, malformed HTML, and exhausted limits. Repeating extraction must yield identical observations. Tests should assert the public analysis result, including its coverage gaps, rather than the arrangement of internal stack frames.

## Port naming and attribution

A genuine isolated Rspamd port should retain recognizable names and explain every changed behavior. Its comment should link a pinned GitHub file and function. A general parse5 collector should retain a descriptive local name and say that its traversal design is informed by `html_append_tag_content`. Calling it a 1:1 port would be inaccurate.

For example, a future adaptation could use this provenance comment:

```ts
// Traversal design informed by Rspamd's html_append_tag_content:
// https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L1975-L2245
// Adaptation: parse5 supplies decoded nodes and UTF-16 source locations;
// this collector does not implement Rspamd's CSS visibility or byte buffers.
```

Rspamd's source carries Apache-2.0 notices. Copying or translating implementation requires the applicable license and attribution material as well as a modification notice. A source link alone does not replace those obligations. No upstream implementation was copied into runtime code during this review.
