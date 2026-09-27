# Email images and action links

The offline extractor records `a[href]` and `img[src]` occurrences, including which link encloses each image. It can expose a message using a familiar image host while directing clicks elsewhere. Different hosts are an observation, not a verdict: legitimate messages also use separate image and download services.

## Extract and review locally

Supply a decoded **UTF-8 HTML body**, not an original `.eml`, a rendered page, or HTML reconstructed from prepared text. For original-message MIME decoding, use [email analysis](email-analysis.md). Preserve the original separately and record how you obtained its HTML body.

From the repository root, using an existing case directory under the ignored `evidence/` folder:

```sh
npm --silent run extract:links -- evidence/example/body.html evidence/example/links.json
```

The command reads a regular local file, makes no network requests, and writes one new JSON file with mode `0600`. It refuses to overwrite an existing file. `extraction` contains private full references, bounded anchor/alt text, and source positions. `modelSummary` is an optional host-only inspection projection. Neither input nor output content is printed. Keep the output inside `evidence/`; Git ignoring it is not a filesystem access boundary.

For Flue assessment, use the [original-message command](email-analysis.md#add-an-ai-assessment) with a separately reviewed text file. The old triage `--html` pairing is retired. MIME analysis feeds decoded HTML directly into this extractor.

The standalone summary retains selected hosts, roles, relationships and coverage. Hostnames can contain tracking identifiers, so it is not anonymization. It does not itself send anything to a model.

## Interpret the result

| Field | Meaning |
| --- | --- |
| `quoteContext` | `marked_quote` inside a recovered blockquote or `div.gmail_quote`, otherwise `unmarked`; not proof of authorship. |
| `id` | Identifier within this extraction; repeated references remain separate occurrences. |
| `kind` | An anchor destination or image source. |
| `reference` | HTML-decoded attribute value and syntax classification. HTTP(S) references also retain the URL parser's serialization and full hostname, including IP literals. |
| `enclosingAnchorId` | Anchor occurrence in the recovered tree, or `null`. Relative, empty and unsupported anchor destinations still have IDs. |
| `attributeSpan`, `elementSpan` | Half-open UTF-16 offsets into the supplied HTML string, or `null`. Not offsets into original MIME bytes. Attribute slices preserve literal entity spelling. |
| `text`, `alt` | Bounded source text, not rendered visibility. Truncation is explicit. |
| `parseErrors` | Recovery diagnostics counted by code; not evidence of intent. |

For `<a href="https://download.example/setup"><img src="https://brand.example/logo.png"></a>`, the summary retains `brand.example`, `download.example` and their image/link relationship. It omits `/setup` and `/logo.png`. An unenclosed logo remains an image observation without an asserted clickable relationship.

## Parsing and coverage

parse5 8.0.1 applies [WHATWG HTML tree construction](https://html.spec.whatwg.org/multipage/parsing.html). One iterative depth-first walk then carries the enclosing anchor. Recovery can move elements or create nodes. Enclosure is tree-derived, not lexical nesting, visual placement, or proof that all mail clients agree. No rendering, script execution or resource fetching occurs. `scriptingEnabled: false` selects `noscript` parsing behavior; it is not a sandbox switch.

The standard [URL parser](https://url.spec.whatwg.org/) classifies values without a base URL. Relative paths remain unresolved; `<base>` is counted but not applied. For `//host/path`, HTTP-family parsing extracts the hostname into a distinct `scheme_relative` observation without claiming a scheme or resolved destination. Content IDs, data URLs, other schemes, empty values and invalid references remain distinguishable. Query strings do not establish redirects. Even an HTTP image URL might identify an embedded MIME part via Content-Location; `embeddedResourceResolution: unavailable` leaves that question open.

Coverage counts record encountered base elements, srcset, styles, SVG, forms, scripts, templates, comments and other observed URL-bearing attributes. SVG, template, script, style and other non-HTML subtrees are skipped. Counts describe the inspected portion, not every reference in the input. CSS URLs, SVG links, form destinations, client-specific conditional markup, MIME resolution, attachments, QR codes and browser visibility are not implemented.

| Limit | Behavior |
| --- | --- |
| 512 KiB UTF-8 HTML | Reject before parsing; never parse a truncated file. The local reader also rejects invalid UTF-8. |
| 20,000 visited nodes | Stop and report `node_limit`. |
| 200 occurrences | Stop before another occurrence and report `occurrence_limit`. |
| 4,096 UTF-16 units per retained reference field | Classify before limiting details: HTTP(S) and scheme-relative hosts survive long paths/queries. Oversized value, URL or hostname fields become `null`; other oversized references get an omitted marker. Report `reference_limit`. |
| 256 UTF-16 units per text/alt excerpt | Clip without splitting a surrogate pair; flag truncation and report `text_limit`. |

The input limit bounds acquisition and parser input. parse5 builds its tree before traversal limits apply. There is no synchronous parser deadline or claim of public-upload-service suitability; that deployment needs its own concurrency and isolation policy. Missing links and partial coverage never certify safety.

## Reuse and updates

```ts
import { extractEmailLinks } from '@angry-carp/checks/email-links';

const observations = extractEmailLinks(decodedHtml);
```

The function validates its input and performs no I/O. File loading and model projection belong to `agent/`. Workers execution and bundling have not been verified.

Only parse5's public `parse` function is called. No serializer, streaming, browser or MIME package is added. A named import does not remove other installed code: parse5's public entry point re-exports other modules. Avoid private import paths or copying parser internals merely to shrink the apparent dependency.

parse5 is pinned to `8.0.1`; entities is transitive and locked to `8.1.0`. Before updating, review exact release age, changes, advisories, dependencies, install hooks, archive integrity and available signatures. Update the recorded parser version with the package, run `npm test` and `npm run check:types`, and review malformed-HTML and disclosure behavior. No automatic updates run. [Artifact review](research/email-link-extraction.md#accepted-dependencies-and-implementation), [ADR 0010](adr/0010-extract-email-link-roles.md) and [scanner precedents](research/email-link-scanner-precedents.md) record the evidence and decisions.

The standalone command belongs to `cli/` and consumes the `@angry-carp/checks/email-links` export. [ADR 0012](adr/0012-separate-cli-from-flue.md) separates it from Flue; the public library owns both extraction and `summarizeEmailLinks`.

## Body text for Unicode inspection

The same traversal now returns `bodyText` segments alongside references. Text
nodes are already entity-decoded by parse5. Inline elements preserve word
continuity, while structural block elements and skipped subtrees separate
segments. Each segment carries `quoteContext`. Head content, script, style,
template, SVG, and foreign subtrees do not supply body text.

These segments describe extracted text, not computed visibility. Text styled
with CSS remains available for inspection, including hidden preheaders. The
existing unsupported-style coverage gap remains. Image alternative text stays
in image observations rather than being inserted into body text.

Unicode example offsets address the individual decoded segment in UTF-16,
not the original HTML or MIME bytes. Segment IDs in email analysis use
`<part-id>/html-text<index>`. Their source is the corresponding HTML part.
The host-only summary excludes body text. Node and occurrence limits still
stop traversal and report partial coverage, including unexamined body text.
The existing input-size bound limits retained text, and each call starts with
fresh state.

The traversal design cites Rspamd's pinned `html_append_tag_content` function
in the code. This extension is independently implemented over parse5, not a
translation of Rspamd's CSS-aware parser. See the
[provenance notice](../lib/licenses/README.md#rspamd-html-traversal-precedent).

## Script constructs and inline CSS declarations

The existing traversal now collects `scripts` and `styles`. Both retain
source spans into supplied HTML but no script payloads or raw style values.
The host-only summary continues to select its fields explicitly.

Script observations distinguish JavaScript script elements, external scripts,
`on*` event-handler candidates, and JavaScript URLs in selected navigation
attributes. HTML entities are decoded by parse5; URL parsing also recognizes
ASCII tabs and newlines within a scheme. JSON data blocks are not classified
as JavaScript. Unknown `on*` attributes are candidates rather than verified
browser event handlers. External script bodies are not fetched.

Rspamd's thirteen script keywords are matched with ASCII boundaries and case
folding. Labels preserve upstream order and appear once per construct. This
small matcher is a TypeScript translation with its Apache-2.0 notice. It does
not parse JavaScript or unpack arbitrary obfuscation. Comments and strings can
match; concatenated or escaped spellings can evade it. See the
[source review](research/html-javascript-detection-precedents.md).

For inline style attributes, CSSTree parses declaration lists, including CSS
comments and escaped identifiers. Fixed observations identify `display:none`,
`visibility:hidden`, `visibility:collapse`, and zero opacity. Duplicates are
collapsed. Declarations remain evidence even if a later declaration overrides
them. No cascade winner, inherited visibility, or browser rendering is inferred.
CSS parsing never removes text from Unicode inspection.

Each HTML extraction retains at most 200 script constructs and 200 inline
style results. Further elements remain a coverage gap. A style attribute over
16,384 UTF-16 code units is not parsed. CSS parse failures and parser recovery
are recorded without copying parser messages that could disclose content.
Existing node, link, and input limits still apply. All collector state belongs
to one invocation; no locks, network resources, or task injections are needed.

Unsupported script execution and CSS resolution remain explicit gaps. Skipped
SVG, templates, and foreign subtrees are still unexamined. Stylesheets,
selectors, custom properties, and computed visibility need a separate
implementation. See the [CSS engineering review](research/css-visibility-engineering.md).
