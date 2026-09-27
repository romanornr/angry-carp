# Angry Carp's checks against the established sign inventory

Researched 2026-09-27 for the ticket "Map Angry Carp's checks against the established sign inventory" on the warning-level map. The question: for every established sign about email content, links, senders or authentication, does Angry Carp already check it, check part of it, or not check it at all?

This note is the input for choosing weights and for the list of signs to build next. It extends the short comparison in [phishing sign weights](phishing-sign-weights.md).

## Sources

| Source | Pinned at | What was read |
| --- | --- | --- |
| [`rspamd.csv`](phishing-signs/rspamd.csv) | Rspamd [`763b21f`](https://github.com/rspamd/rspamd/tree/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf) | all 256 scored symbols |
| [`spamassassin.csv`](phishing-signs/spamassassin.csv) | SpamAssassin [`d39a7b0`](https://github.com/apache/spamassassin/tree/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules) | all 640 scored rules |
| [`sublime.csv`](phishing-signs/sublime.csv) | Sublime rules [`1f95e6d`](https://github.com/sublime-security/sublime-rules/tree/1f95e6d8e2f3153707b451812502741acbb4fe9b/detection-rules) | all 1,271 rules, by name, severity and tags |
| Angry Carp | working tree on 2026-09-27 | [`findings.ts`](../../lib/src/email-analysis/findings.ts), [`observations.ts`](../../lib/src/email-analysis/observations.ts), [`analyze-email.ts`](../../lib/src/email-analysis/analyze-email.ts), [`parse-message.ts`](../../lib/src/email-analysis/parse-message.ts) and the modules under `lib/src/` for lookalikes, Unicode, link inspection, link extraction, CSS, JavaScript and lookups |

A Sublime rule named below lives at `detection-rules/<name>.yml` under the pinned Sublime link.

How to read the numbers:

- **Rspamd weight.** Points added to the message score. Rspamd junks a message at 6 and rejects it at 15, so a sign weighted 6 or more decides alone. Weight 0 means the sign is recorded for other rules to combine, not scored.
- **SpamAssassin score.** Two numbers, "local / network". The first is used when network tests and Bayes are off, the second when both are on. A message needs 5 points.
- **Sublime severity.** Low, medium, high or critical. Almost every Sublime rule combines several signals, so a Sublime rule is at best *partly* matched by one Angry Carp check.

## Result in numbers

| Inventory | Relevant signs | Covered | Partly covered | Missing | Skipped |
| --- | --- | --- | --- | --- | --- |
| Rspamd | 121 | 3 | 24 | 94 | 135 |
| SpamAssassin | 130 | 1 | 26 | 103 | 510 |
| Sublime | 1,206 | 0 | see Table 1 | most | 65 |

"Covered" means Angry Carp raises a finding for the same thing. "Partly covered" means Angry Carp checks a narrower case, reads only a reported claim, or collects the data without raising a finding. The Rspamd "missing" count includes 39 attachment symbols, 25 of which have weight 0.

Sublime is not counted rule by rule. Its rules combine sender history, language models, image analysis and link checks, so one Angry Carp check never matches a whole rule. Table 1 names the Sublime rules and tags that share a component with each Angry Carp finding. Table 2 counts Sublime rules per tag.

## Table 1: Angry Carp findings and their closest established equivalents

Code names are Angry Carp's finding codes. "Concern" or "observation" is Angry Carp's own ranking for an unquoted occurrence.

| Angry Carp code | What triggers it | Rspamd | SpamAssassin | Sublime | Coverage |
| --- | --- | --- | --- | --- | --- |
| `invisible_url_authority` | A hidden (default-ignorable) character in a link's host part | `URL_ZERO_WIDTH_SPACES` **7.0**; `URL_RTL_OVERRIDE` **6.0** (U+202E is default-ignorable, so Angry Carp counts it) | none | `html_bidi_rtl_override` medium; `link_outlook_left_to_right_exploit` medium; `link_display_text_excessive_right_to_left_marks` low | Covered for the host. Hidden characters in the path or query are not checked. |
| `mixed_script_label` | A domain label mixing writing systems that Chromium disallows | `R_MIXED_CHARSET_URL` **7.0**; `URL_HOMOGRAPH_ATTACK` 5.0 | none | `punycode_sender_domain` high; `link_contains_punycode_characters` medium | Covered. Sublime flags any punycode; Angry Carp flags only incompatible mixtures, which is narrower and quieter. |
| `domain_resemblance` | A host resembling an operator-supplied or brand-directory domain (confusable skeleton, reference label inside a longer label, reference domain embedded, one swapped letter pair, diacritic folding) | `URL_HOMOGRAPH_ATTACK` 5.0 (mixed scripts only) | `SPOOF_COM2COM` 0.001 / 0.001; `SPOOF_COM2OTH` 0.001 / 0.001; `SPOOF_NET2COM` 0 / 0 (".com" inside a hostname) | `lookalike_sender_domain` high; `vendor_impersonation_thread_hijack` high; `brand_impersonation_zoom_lookalike` high; tag *Lookalike domain*: 65 rules (22 high, 33 medium, 10 low) | Partly. Sublime's `lookalike_sender_domain` compares the sender domain with the recipient organisation's own domains at an edit distance of one (one letter added, removed or changed) and requires a new or unsolicited sender. Angry Carp compares against operator and brand-directory references, and does not check one-letter edits; its swap check covers a different case. |
| `image_action_domain_difference` | An image and the link around it or beside it use different registered domains | `PHISHING` 4.0 (link text names a different site from the real link), closest match only | none | `brand_impersonation_ms_image_link_free_host` high; `link_mismatch_shopify_template` medium | Partly. Established filters compare link *text* with the link target; Angry Carp compares the image host with the link target. |
| `login_hint_recipient_lookalike` | A sign-in link pre-fills an address imitating the recipient's (same name, lookalike domain) | none | none | 21 link rules whose names mention the recipient, which look for the *real* recipient address in a link (9 high, 12 medium), such as `link_recipient_email_in_eta_param` high; `impersonation_recipient_domain` medium; `sender_local_part_built_from_recipient` low | Partly, and in a different direction. Sublime flags the real address in a link; Angry Carp flags an imitation of it. Neither covers the other. |
| `google_saml_profile_redirect` | A Google SAML sign-in link that can pass the reader to another organisation's login page | none | none | `open_redirect_shibboleth` high (a single sign-on parameter used as a redirect); tag *Open redirect*: 166 rules | Angry Carp-specific. Sublime treats single sign-on redirects as open-redirect abuse. |
| `microsoft_oauth_authorization` | A Microsoft link asking a user to approve an app's access | none | none | `link_office365_suspicious_app_authorization` high; `link_microsoft_device_code_authentication_with_suspicious_indicators` high; `link_microsoft_device_code_phish` medium | Partly. Angry Carp does not check device-code sign-in. |
| `concealed_google_saml_recipient_lookalike` | One Google SAML link with a hidden character in its host *and* a pre-filled imitation of the recipient's address | Nearest is its component `URL_ZERO_WIDTH_SPACES` **7.0**, enough alone | none | No equivalent; it follows Sublime's pattern of giving high severity to combinations | Angry Carp-specific combination. |
| `invisible_character_stuffing` | At least 100 hidden characters in a row, or at least 100 making up over half the text | none (`R_MIXED_CHARSET` 5.0 is a different trick) | none | `body_invisible_unicode_student_loan_callback` medium; `callback_phishing_zero_width_obfuscation` medium | Partly. Sublime rules use the same trick only together with a callback lure or free-mail sender. |
| `invisible_ascii_word` | Hidden characters splitting a word between English letters | none | `GAPPY_SUBJECT` 0.1 / 0.1 (visible gaps such as "G.a.p.p.y", related only) | same two rules as above | Partly, same as above. |
| `soft_hyphen_word` | Soft hyphens splitting a word | none | none | none | No established equivalent. |
| `html_script_construct` | A script element, external script, event-handler attribute or `javascript:` link in the HTML body | `SVG_SCRIPT` 0.1 (SVG files only) | `HIDE_WIN_STATUS` 0.001 / 0.001 (script hiding the status bar) | `body_cve_2023_5631` critical and `body_cve_2026_42897` critical (webmail script-injection exploits); `credential_theft_js_date_manipulation` medium; tag *Scripting*: 74 rules (4 critical, 50 high), mostly attachments and landing pages | Partly. Angry Carp checks the body only, not attachments or the linked page. |
| `script_keyword_indicators` | Script text containing a word from Rspamd's SVG keyword list (`atob`, `eval`, `fromCharCode` and others) | Same list feeds `SVG_SCRIPT` 0.1 | `JS_FROMCHARCODE` 0 / 0 | `body_html_smuggling_atob_in_body` high | Covered as a word match. Sublime's high rule adds entropy and other signals. |
| `css_hiding_declaration` | An inline style with `display:none`, `visibility:hidden`, `visibility:collapse` or `opacity:0` | no scored symbol in the inventory | `HTML_FONT_LOW_CONTRAST` 0.713 / 0.001; `TVD_VIS_HIDDEN` 0 / 0 | `link_hidden_span_split_url` high; `evasion_hidden_content_freemail` medium; `body_css_clip_path` medium; `body_css_zero_dimension_table_column` medium | Partly. Angry Carp misses hiding by colour, font size, clipping, zero size and style sheets. |
| `reported_authentication` | A supplied `Authentication-Results` claim for SPF, DKIM or DMARC; fail, softfail or policy become concerns | `DMARC_POLICY_REJECT` 2.0; `DMARC_POLICY_QUARANTINE` 1.5; `R_SPF_FAIL` 1.0; `R_DKIM_REJECT` 1.0; `DMARC_POLICY_SOFTFAIL` 0.1; `R_SPF_SOFTFAIL` 0; passes −0.1 to −0.5 | `DMARC_REJECT` 0.001 / 1.797; `DMARC_QUAR` 0.001 / 1.198; `SPF_SOFTFAIL` 0 / 0.665; `SPF_FAIL` 0 / 0.001; `DKIM_INVALID` 0.1 / 0.1 | `self_sender_cred_theft_auth_failures` high; `headers_spf_temp_error` medium; tag *Spoofing*: 57 rules (17 high) | Partly. Angry Carp reads a claim without checking it, does not look up the domain's published DMARC policy (Rspamd's weight depends on it), and ignores ARC. |
| `supplied_source_requires_assessment` | An operator-supplied source note claiming support or contradiction | Nearest: `PHISHED_OPENPHISH` 7.0, `DBL_PHISH` 7.5 | Nearest: `URIBL_DBL_PHISH` 0 / 2.5 | Nearest: `observed_malicious_body_link_domains` high | No true equivalent. List hits come from a trusted feed; Angry Carp's notes are unverified. |

## Table 2: established signs Angry Carp does not check

Grouped by category, strongest first within each group. "Already collected" names data Angry Carp gathers today without raising a finding, which makes those signs cheap to add.

### Links

| Sign | Rspamd | SpamAssassin | Sublime | Already collected |
| --- | --- | --- | --- | --- |
| Link domain on a phishing, malware or abuse list | `DBL_PHISH`, `PH_SURBL_MULTI`, `URIBL_BLACK`, `MW_SURBL_MULTI` **7.5**; `PHISHED_OPENPHISH`, `PHISHED_PHISHTANK` **7.0**; `DBL_ABUSE_PHISH`, `URIBL_SBL` **6.5** | `URIBL_DBL_PHISH` 0 / 2.5; `URIBL_BLACK` 0 / 1.7; `URIBL_PH_SURBL` 0 / 0.61 | `observed_malicious_body_link_domains`, `_root_domains`, `_urls` high | no |
| Very long user name before `@` in a link, hiding the real host | `URL_USER_VERY_LONG` 5.0; `URL_USER_LONG` 3.0; `URL_USER_PASSWORD` 2.0 | none | `attachment_userinfo_qr` high; `link_hidden_domain_using_at_symbol_with_suspicious_indicators` low | no |
| Hacked WordPress site hosting the page | `HACKED_WP_PHISHING` 4.5 | none | `link_wordress_recipient_email` high; `link_wp-admin_path_mismatch` medium | no |
| Link text naming one site while the link goes elsewhere | `PHISHING` 4.0 | `HTTPS_HTTP_MISMATCH` 0.1 / 0.1 | `link_hotel_url_redirect` medium; `cred_phish_displayurl_port` medium | link text is extracted but not compared |
| Numeric IP address as the host, especially with a user name | `URL_NUMERIC_IP_USER` 4.0; `URL_NUMERIC_IP` 1.5; `URL_NUMERIC_PRIVATE_IP` 0.5 | `NUMERIC_HTTP_ADDR` 0 / 1.242; `NORMAL_HTTP_TO_IP` 0.159 / 0.001 | `link_numeric_ip_obfuscation` medium; `link_ipv4_in_ipv6` medium | IP hosts are recognised and looked up in RDAP |
| Link domain registered very recently | `SEM_URIBL_FRESH15` 3.0 (under 15 days) | none | Whois-based rules: 68 (18 high), such as `open_redirect_pointing_to_new_domain` medium | yes, RDAP registration dates |
| Several `@` signs, invalid Unicode or a suspicious top-level domain | `URL_MULTIPLE_AT_SIGNS`, `URL_BAD_UNICODE`, `URL_SUSPICIOUS_TLD` 3.0 each | none | `body_unicode_slashes_in_url` low; `link_susp_tld_hosting_clientjs` medium | no |
| Malformed or disguised addresses: backslashes, excess dots, no top-level domain, odd escapes, split schemes, stacked rewriters | `URL_BACKSLASH_PATH`, `URL_EXCESSIVE_DOTS`, `URL_NO_TLD` 2.0 each; `URL_VERY_LONG` 1.5 | `URI_NOVOWEL` 0.5; `URI_HEX`, `HTTP_ESCAPED_HOST` 0.1; `WEIRD_PORT` 0.001 | `malformed_url_prefix` high; `link_obfuscation_split_anchor_scheme` high; `link_multiple_rewrite_encoders_high` high; `sus_urllink_hTTPs` medium | no |
| Open redirects and links embedding other links | `DBL_ABUSE_REDIR` 5.0; `URL_QUERY_MULTIPLE_URLS` 2.0; `URL_REDIRECTOR_NESTED` 1.0 | `YAHOO_RD_REDIR`, `YAHOO_DRS_REDIR` 0 | tag *Open redirect*: 166 rules (24 high, 136 medium); `link_multiple_http_protocols_in_single_url` medium | no |
| The recipient's real address or domain inside a link | none | none | 21 rules (9 high), such as `link_recipient_domain_in_path` high | pre-filled sign-in addresses are compared with recipients, but only lookalikes are flagged |
| Free file hosts, free subdomain hosts, IPFS | none | `LIVEFILESTORE` 0.1 | tags *Free file host* 115 (36 high), *Free subdomain host* 61 (22 high), *IPFS* 4 | no |
| QR codes carrying the link | none | none | tag *QR code*: 31 rules (24 high) | no; images are not decoded |

### Sender

| Sign | Rspamd | SpamAssassin | Sublime | Already collected |
| --- | --- | --- | --- | --- |
| Sender or reply-to address on a known-bad list | `MSBL_EBL` **7.5**; `RSPAMD_EMAILBL` 2.5 | none | `observed_malicious_sender_*` and `observed_malicious_reply_to_*`: 6 rules, all high | no |
| Reply-To going somewhere other than From, especially a free-mail address | none | `REPLYTO_WITHOUT_TO_CC` 2.399 / 1.552; `FREEMAIL_FORGED_REPLYTO` 1.199 / 2.095; `FREEMAIL_REPLYTO` 1.0; `FREEMAIL_REPLY` 1.0 | `headers_freemail_replyto_returnpath_mismatch` high; 23 reply-to rules (5 high) | Reply-To host is recorded |
| Display name impersonating an executive, employee or the recipient's organisation | none | none | tags *Impersonation: VIP* 27 (19 high), *Impersonation: Employee* 23 (10 high); `impersonation_recipient_domain_display_name` medium | display names only select brand candidates |
| From-address oddities (starts with digits, blank name, illegal characters, no user part) | none | `FROM_STARTS_WITH_NUMS` 2.801 / 0.738; `FROM_ILLEGAL_CHARS` 2.192 / 0.036; `FROM_BLANK_NAME` 2.099 / 0.723; `FROM_NO_USER` 0.001 / 0.798 | `headers_system_account_spoof` medium; `sender_local_part_contains_ip` medium | From address is parsed |
| Sender domain not a full name, or with no A or MX record | `HFILTER_FROMHOST_NOT_FQDN` 3.0; `HFILTER_FROMHOST_NORES_A_OR_MX` 1.5; `HFILTER_FROMHOST_NORESOLVE_MX` 0.5 | `NO_DNS_FOR_FROM` 0 / 0.001 | none named | yes, MX and TXT lookups for sender hosts |
| Similar addresses in the recipient list, or recipients hidden | none | `SUSPICIOUS_RECIPS` 2.499 / 2.510 | `recon_recipients_bccd_undisclosed` low and several medium "undisclosed recipients" combinations | recipients are parsed |
| Sender or reply-to domain registered very recently | none | none | `generic_service_abuse_reply_to` high; `callback_phishing_invoice_fraud_30d_domains` medium | yes, RDAP registration dates |
| From differs from the envelope sender | `FORGED_SENDER` 0.3 | none | `headers_freemail_replyto_returnpath_mismatch` high | Return-Path host is recorded |
| First-time or unsolicited sender | none | none | 117 rule names depend on it | no; needs mailbox history Angry Carp does not have |
| Free-mail sender | none | `FREEMAIL_FROM` 0.001 | tag *Free email provider*: 83 rules, always combined | no free-mail list |

### Content

| Sign | Rspamd | SpamAssassin | Sublime | Already collected |
| --- | --- | --- | --- | --- |
| Words mixing alphabets in the subject or body | `R_MIXED_CHARSET` 5.0 | none | `link_cyrillic_substitutions_unsolicited` medium; `fake_warning_banner_confusables` medium | script mixing is checked in domain labels only |
| Unfilled template or the recipient's name in the subject | none | `UNRESOLVED_TEMPLATE` 3.035 / 1.252; `LOCALPART_IN_SUBJECT` 0.001 / 1.107 | `body_html_class_name_placeholder_rcpt` high; `mass_campaign_recipient_address_new_sender` medium | no |
| Text and HTML versions saying different things | none | `MPART_ALT_DIFF_COUNT` 2.799 / 1.112; `MPART_ALT_DIFF` 2.246 / 0.790 | none named | both parts are decoded |
| Mostly images with little text, or a short HTML body that is one linked image | none | `HTML_IMAGE_ONLY_24` up to 2.799 / 1.618; `HTML_SHORT_LINK_IMG_1` 2.215 / 0.001 | tag *Image as content*: 46 rules (20 high) | image and link occurrences are recorded |
| Heavily obfuscated HTML or hiding comments | none | `HTML_OBFUSCATE_20_30` 2.499 / 1.999; `HTML_OBFUSCATE_90_100` 2.0; `OBFUSCATING_COMMENT` 0 / 0.723 | `body_css_clamp` medium; `body_css_zero_value_calc` medium | no |
| Body is only a URL, or one line of text with a URL | `HFILTER_URL_ONELINE` 2.5; `HFILTER_URL_ONLY` 2.2 | none | none named | no |
| Fake reply or fabricated thread | none | `FAKE_REPLY_C` 0.688 / 1.486 | `vip_impersonation_prev_thread_space_colon` high; `headers_reply_to_wildcard_sender` high | no |
| Page title differs from the subject; saved web page | none | `HTML_TITLE_SUBJ_DIFF` 1.149 / 2.036; `HTML_COMMENT_SAVED_URL` 0.198 / 1.391 | none named | no |
| Credential-theft, urgency or payment language | none | `FILL_THIS_FORM_FRAUD_PHISH` 1.195 / 0.334; `TVD_PH_SEC`, `TVD_PH_REC` 0.1 | language-model rules: 294 (87 high) | left to the AI assessment by design |
| Brand logos or text found in images | none | none | computer vision 101 (46 high); text recognition 88 (41 high) | no |
| Callback lure (a phone number to call) | none | none | tag *Out of band pivot*: 56 (16 high); 101 rules target callback phishing | no |
| Forms, frames or plugins in HTML | none | `HTML_FORMACTION_MAILTO`, `HTML_IFRAME_SRC` 0; `HTML_EMBEDS` 0.001 | none named | no |

### Authentication

| Sign | Rspamd | SpamAssassin | Sublime | Already collected |
| --- | --- | --- | --- | --- |
| Sender domain's SPF record allows any server (`+all`) | `R_SPF_PLUSALL` 4.0 | none | none | yes, TXT lookup for sender hosts |
| Strength of the published DMARC policy (reject, quarantine, none) | `DMARC_POLICY_REJECT` 2.0 vs `_QUARANTINE` 1.5 vs `_SOFTFAIL` 0.1 | `DMARC_REJECT` 1.797 vs `DMARC_QUAR` 1.198 vs `DMARC_NONE` 0.898 (network scores) | `spoofable_internal_domain_suspicious_signals` medium (organisation domain whose SPF and DMARC results are "none") | no; `_dmarc` records are not queried |
| Checking SPF, DKIM and DMARC afresh instead of trusting a supplied header | all `R_SPF_*`, `R_DKIM_*`, `DMARC_*` | all `SPF_*`, `DKIM_*`, `DMARC_*` | all header-analysis rules | no, by design so far |
| ARC chain results | `ARC_REJECT` 1.0; `ARC_INVALID` 0.5; `ARC_ALLOW` −1.0 | `ARC_INVALID` 0.1; `ARC_VALID` −0.1 | none named | no |
| DKIM signature from the From domain (alignment) | `R_DKIM_ALIGNED` −0.1 | `DKIM_VALID_AU` −0.1 | Sublime exempts genuine brand domains when DMARC passes | signing domain shown in the finding text, not compared |
| Microsoft composite authentication (`compauth`) failures | none | none | `self_sender_cred_theft_auth_failures` high; `recipients_undisclosed_compauth_check` medium | no |

### Attachments

Angry Carp records attachments by size only and inspects none of them.

| Sign | Rspamd | SpamAssassin | Sublime |
| --- | --- | --- | --- |
| Archive inside an archive; executable in a split RAR | `MIME_ARCHIVE_IN_ARCHIVE` 5.0; `MIME_EXE_IN_GEN_SPLIT_RAR` 5.0 | none | archive analysis: 105 rules (2 critical, 59 high) |
| Suspicious PDF | `PDF_SUSPICIOUS` 4.5; `PDF_ENCRYPTED` 0.3; `PDF_JAVASCRIPT` 0.1 | none | tag *PDF*: 119 rules (42 high) |
| Attachment type not matching its content | `MIME_BAD_ATTACHMENT` 4.0 | `MIME_SUSPECT_NAME` 0.1 | none named |
| Disguised file names: double extension, dangerous extension, hidden Unicode in the name | `MIME_DOUBLE_BAD_EXTENSION` 3.0; `MIME_BAD_EXTENSION` 2.0; `MIME_BAD_UNICODE` 2.0 | `MICROSOFT_EXECUTABLE` 0.1 | `macos_applescript_double_extension_malware` high |
| Encrypted or obfuscated archive | `MIME_ENCRYPTED_ARCHIVE` 2.0; `MIME_OBFUSCATED_ARCHIVE` 2.0 | none | tag *Encryption*: 27 rules (9 high) |
| HTML attachment that builds a file or page in the browser (HTML smuggling) | none | none | tag *HTML smuggling*: 53 rules (1 critical, 40 high) |
| Office macros, embedded objects, remote templates, exploits | `OOXML_MACROS`, `OOXML_OLE_OBJECT`, `OOXML_REMOTE_TEMPLATE` 0 (recorded only) | none | tags *Macros* 21 (2 critical, 13 high), *Exploit* 19 (5 critical) |
| SVG with script, form, embedded HTML or redirect | `SVG_SCRIPT`, `SVG_FORM`, `SVG_FOREIGN_OBJECT`, `SVG_REDIRECT` 0.1 each | none | `link_svg_rcpt_address` high |
| Known-bad attachment hash | none | none | `observed_malicious_attachment_sha256` high |

## What was skipped and why

**Rspamd: 135 of 256 skipped.**

- 72 relay and sender-IP reputation symbols (`rbl` group: Spamhaus ZEN, SenderScore, Mailspike, DNSWL). They rate the delivering server, which a forwarded or saved message cannot reliably show.
- 21 HELO, hostname and reverse-DNS checks (`hfilter`). Relay properties again.
- 19 status and exclusion markers, such as "query blocked", "unrecognised result" and "phished URL on an exclusion list".
- 8 header-structure symbols (mailing list, bounce, one Received header, envelope recipients). They need delivery-time data or concern bulk mail.
- 8 local allow and block lists (`whitelist`), 4 shared content-hash lookups (`fuzzy`), 2 Bayes and 1 mail-client symbol.

**SpamAssassin: 510 of 640 skipped.**

- 153 relay and network reputation rules (Received headers, HELO, reverse DNS, IP blocklists and allow lists).
- 71 Bayes, collaborative hash (DCC, Razor, Pyzor), fuzzy-word and local allow-list rules, plus the obsolete DKIM ADSP rules.
- 68 mail-client and Message-ID forgery rules, which match the fingerprints of old spam tools.
- 6 administrator notices about blocked queries.
- 212 others: spam vocabulary (drugs, stocks, loans, lottery, adult content), MIME and charset formatting quirks, HTML tag-balance statistics, date errors and bounce detection. None targets phishing.

**Sublime: 65 of 1,271 skipped.** Their attack types are only spam, extortion, reconnaissance, or none at all. Every other rule is counted in the tag totals above.

The 21 SpamAssassin `URIBL_*` domain-list rules were not skipped. They check the domains of links in the message, not the relay, so they count as missing.

## Limits of this mapping

- Coverage verdicts come from reading which conditions trigger each finding in `findings.ts` and its inputs. They say nothing about how well either side performs on real mail.
- Some SpamAssassin rules have no description in the inventory (`HTTPS_HTTP_MISMATCH`, `FAKE_REPLY_C`, `REPLYTO_WITHOUT_TO_CC`, `HTML_TITLE_SUBJ_DIFF`, `TVD_PH_*`). They were read from the rule name only.
- Sublime tag totals overlap, since one rule can carry several tags.
- Rspamd hides text using computed visibility inside its HTML parser. That produces no scored symbol, so no Rspamd weight exists for `css_hiding_declaration`.
- Angry Carp flags hidden characters only in a link's host. This note did not check whether Rspamd's `URL_ZERO_WIDTH_SPACES` and `URL_RTL_OVERRIDE` look at the whole address.
