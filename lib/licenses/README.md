# Upstream code notices

These notices accompany specific upstream adaptations in `@angry-carp/checks`.
The package includes this directory in its distribution.

## Google Safe Browsing

`src/url-privacy/recursive-unescape.ts` adapts `unescape`, `recursiveUnescape`,
and hexadecimal decoding from Google's Go Safe Browsing implementation.
The source retains `Copyright 2016 Google Inc. All Rights Reserved.` and the
Apache notice. Its comment describes the TypeScript adaptation's changes.

- [Pinned upstream source](https://github.com/google/safebrowsing/blob/bbf0d20d26b32d99fd21664677fe31ee9f0f66e3/urls.go)
- [Apache License 2.0](google-safebrowsing-Apache-2.0.txt)

## Chromium

`maybeRemoveDiacritics` in `src/lookalikes/compare-domains.ts` adapts Chromium's
diacritic transformation and Latin/Greek/Cyrillic eligibility check.
The upstream source bears `Copyright 2020 The Chromium Authors`.
The helper retains that attribution and describes its broader mark eligibility
and NFD-first check. Chromium's BSD-style license is separate from the Apache
license above.

- [Pinned upstream source](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/url_formatter/spoof_checks/skeleton_generator.cc)
- [BSD license and upstream copyright notice](chromium-BSD-3-Clause.txt)
- [Pinned upstream license](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/LICENSE)

The adjacent-swap and domain-embedding checks cite Chromium as an algorithmic
precedent. The script-mixing check cites Chromium's policy and ICU's algorithm.
Those implementations use local data structures and control flow; they are not
copies of Chromium's full spoof checker or browser policy.

## Rspamd HTML traversal precedent

`src/email-links/extract-links.ts` independently extends its existing parse5
traversal with text boundaries on entry and completion. Rspamd's
`html_append_tag_content` informed the design. No Rspamd implementation was
copied or translated in this increment, so this entry records provenance
rather than claiming an Apache-licensed source adaptation.

- [Pinned Rspamd function](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L1975-L2245)
- [Upstream source and Apache-2.0 notice](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/html/html.cxx#L1-L15)

The collector uses parse5's decoded nodes and UTF-16 locations. It does not
copy Rspamd's CSS visibility calculations, entity decoder, byte buffers, or
URL processing. Any later source translation must include the applicable
copyright, license, modification, and NOTICE material at that time.

## Rspamd script indicators

`src/javascript/rspamd-script-indicators.ts` translates `contains_word` and
`scan_script`'s keyword selection from `src/lua/lua_svg.cxx`, copyright 2026
Vsevolod Stakhov. The file retains the Apache-2.0 header and identifies the
TypeScript modifications. The port uses local strings and fresh result arrays,
ASCII folding, and upstream keyword order. It does not copy SVG parsing, task
injection, or scoring. The thirteen unique keywords fit within upstream's
default sixteen-indicator cap; the local function has no configurable cap.

- [Pinned source](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/lua/lua_svg.cxx#L248-L289)
- [Upstream Apache-2.0 license](rspamd-Apache-2.0.md)

No separate NOTICE file was found for this source in the reviewed checkout.
The HTML adapter and CSS declaration collector are independent implementations.
CSSTree 3.2.1 is used as an MIT-licensed dependency, not copied or translated.
Its distributed package carries its license.

## Microsoft Sentinel authorization-link checks

`src/link-inspection/inspect-sign-in-link.ts` adapts the Microsoft OAuth host
and tenant-path selection from Sentinel's email hunting query, and exact
mailbox-scope membership from its consent audit rule. The implementation uses
parsed URL components, preserves each occurrence, bounds scope evidence, and
reports requested permissions rather than audit-confirmed grants. It does not
translate Kusto term matching, table joins, audit ingestion, or scheduling.
Google SAML recognition and email review policy are separate local decisions.

- [Pinned email query](https://github.com/Azure/Azure-Sentinel/blob/f6cc4352c34b84d781735967808cfc953376e7f2/Solutions/Microsoft%20Defender%20XDR/Hunting%20Queries/Email%20and%20Collaboration%20Queries/Custom%20Detections/Potential%20OAuth%20phishing%20email%20delivered%20into%20Inbox.yaml)
- [Pinned consent rule](https://github.com/Azure/Azure-Sentinel/blob/f6cc4352c34b84d781735967808cfc953376e7f2/Solutions/Microsoft%20Entra%20ID/Analytic%20Rules/EndUserConsentMailboxOfflineAccess.yaml)
- [Microsoft copyright and MIT license](microsoft-sentinel-MIT.txt)

Subject recovery uses libmime as a dependency. CPython's text-plus-defects
contract informed the independent wrapper; no CPython parser code was copied.
