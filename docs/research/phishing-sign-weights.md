# Which phishing signs are strong enough on their own

Researched 2026-09-27. The question: should one sign be enough to call an email likely phishing, or only a combination? The first scoring rule was built from a single real email, which is not evidence. This note records how established filters answer the question, taken from their source at the commits below.

| Source | Commit | What was read |
| --- | --- | --- |
| [Rspamd](https://github.com/rspamd/rspamd/tree/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf) | `763b21fbd5691ffca33cadd4de5c4394910d6a03` | `conf/scores.d/*.conf`, `conf/actions.conf` |
| [SpamAssassin](https://github.com/apache/spamassassin/tree/d39a7b0a9752821dfba17a024c9a5ebc4311fda0/rules) | `d39a7b0a9752821dfba17a024c9a5ebc4311fda0` | `rules/50_scores.cf`, `describe` lines in `rules/*.cf` |
| [Sublime rules](https://github.com/sublime-security/sublime-rules/tree/1f95e6d8e2f3153707b451812502741acbb4fe9b/detection-rules) | `1f95e6d8e2f3153707b451812502741acbb4fe9b` | every `detection-rules/*.yml` |

## Full inventory

The complete sign lists are in [`phishing-signs/`](phishing-signs/), extracted from the sources above:

- [`rspamd.csv`](phishing-signs/rspamd.csv): 256 scored symbols with group, weight and description.
- [`spamassassin.csv`](phishing-signs/spamassassin.csv): 640 scored rules with scores and descriptions (466 have a description).
- [`sublime.csv`](phishing-signs/sublime.csv): 1,271 detection rules with severity, attack types, tactics and detection methods.

Use these when choosing the next signs to implement. They list what each project checks, not how well each check performs on our mail.

## How the filters decide

- **Rspamd adds weights and lets some signs decide alone.** A message is junked ("add header") at 6 and rejected at 15. Signs weighted 6 or more are enough alone: known-phishing list hits (`PHISHED_OPENPHISH`, `PHISHED_PHISHTANK` 7.0, `DBL_PHISH` 7.5), a link mixing alphabets (`R_MIXED_CHARSET_URL` 7.0), invisible zero-width characters in a link (`URL_ZERO_WIDTH_SPACES` 7.0) and a right-to-left override in a link (`URL_RTL_OVERRIDE` 6.0). Authentication failures are weak alone (`DMARC_POLICY_REJECT` 2.0, `R_SPF_FAIL` 1.0) because forwarding and mailing lists break them.
- **SpamAssassin needs 5 points, and no phishing rule reaches that alone** in the scores read here. Even Spamhaus phishing list hits score 2.5.
- **Sublime gives high severity mostly to combinations across categories**, such as sender, content, link and history. Single-signal rules are usually medium or low. Rules skip a known brand's genuine domain when DMARC passes. Of 1,271 rules, 904 target credential phishing. The most common tactics are social engineering (795), evasion (523), brand impersonation (340) and open redirects (166).
- **Microsoft Defender and Google Workspace** describe holistic evaluation and do not block on failed authentication alone.

A sign is trusted alone when it almost never appears in legitimate mail: a known-phishing list hit, or a link built to deceive the eye. Everything else only counts together.

## Angry Carp's signs against these weights

| Angry Carp sign | Closest established sign | Weight there |
| --- | --- | --- |
| Invisible characters in a link's address | `URL_ZERO_WIDTH_SPACES` | 7.0, enough alone |
| A link domain mixing alphabets | `R_MIXED_CHARSET_URL` | 7.0, enough alone |
| A link domain resembling a known domain | `URL_HOMOGRAPH_ATTACK` | 5.0 |
| The logo and the button go to different domains | `PHISHING` (link text and real link differ) | 4.0, closest match only |
| A sign-in link filling in an imitation of the recipient's address | Sublime uses the recipient's address in a link inside combinations | no weight |
| Script code in the email | `SVG_SCRIPT` 0.1, `PDF_JAVASCRIPT` 0.1 | weak, and not for email bodies |
| Invisible characters padding text or splitting words | none found | no weight |
| A reported DMARC failure with a reject policy | `DMARC_POLICY_REJECT` | 2.0 |
| A Google SAML sign-in or Microsoft app-approval link alone | none | no weight |

Rspamd's weights come from years of tuning on real mail, so borrowing them beats inventing new ones. Signs without an established weight need our own estimate, labelled as such, until a benchmark on real mail confirms or corrects it.

Sublime's DMARC exception must not be copied for tricks inside a link. The Case 2 email really came from Google and passed DMARC, and the attack lived in the link.

## Established signs Angry Carp does not check yet

Strong ones first, by Rspamd weight:

- Known-phishing list hits (OpenPhish, PhishTank, Spamhaus DBL), 6.5 to 7.5. See the Spamhaus evaluation issue in the planning map.
- A right-to-left override character in a link (`URL_RTL_OVERRIDE`), 6.0.
- A very long user field before the `@` in a link (`URL_USER_VERY_LONG`), 5.0.
- A PDF with suspicious properties (`PDF_SUSPICIOUS`), 4.5. Attachments are not scanned.
- Link text naming one site while the link goes to another (`PHISHING`), 4.0.
- A numeric IP address with a user field in a link (`URL_NUMERIC_IP_USER`), 4.0.
- Several `@` signs in a link, suspicious top-level domains, invalid Unicode in a link, and links embedding other links, each 2.0 to 3.0.

Sublime adds whole categories not covered here: open redirects, free file and subdomain hosts, QR codes, HTML smuggling, callback phishing and brand logos detected in images.
