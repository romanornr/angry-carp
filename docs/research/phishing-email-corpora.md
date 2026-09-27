# Public phishing email corpora for the benchmark

Research date: 2026-09-27. This supports the benchmark data line in the warning-level map (`.scratch/planning/verdict/map.md`): "the operator's own phishing plus a public corpus for known phishing." Research only; no dataset was downloaded in full, and nothing was added to the codebase. URL-only feeds such as PhishTank and OpenPhish are out of scope.

## Recommendation

Most candidates fail the bar. Only two public corpora ship original messages with full RFC 5322 headers, intact MIME structure, HTML parts and the original links: Jose Nazario's phishing corpus and `rf-peixoto/phishing_pot`. Use both.

- **Nazario's corpus, primary.** Download it from [monkey.org/~jose/phishing/](https://monkey.org/~jose/phishing/). Contrary to the ticket's assumption, the site is live and still maintained: yearly mbox files run from `phishing-2015` to `phishing-2025`, the last modified 2026-02-19. Legacy files date from 2005 to 2007. Its [README.txt](https://monkey.org/~jose/phishing/README.txt) grants CC-BY-4.0, "enabling derivative works and commercial use." That is the least restrictive licence found. A sample from `phishing-2025` carries `Return-Path`, a `Received` chain, `Authentication-Results`, `DKIM-Signature` and a `text/html` body.
- **phishing_pot, secondary.** Use the frozen public snapshot at commit [`49f6377`](https://github.com/rf-peixoto/phishing_pot/tree/49f63777126b0bdb9eb1f6e770a5c3f9df2b0306/email), dated 2026-09-08. It adds volume and victim-side diversity: 8,615 individual `.eml` files from honeypots, with samples dated as late as April 2026. Its [licence](https://github.com/rf-peixoto/phishing_pot/blob/49f63777126b0bdb9eb1f6e770a5c3f9df2b0306/LICENSE) is CC BY-NC 4.0. Internal benchmarking fits that licence. Shipping samples as fixtures in a commercial distribution does not. The README declares this "the last public commit," so the snapshot will not grow.

Both corpora have one bias that matters for header checks. Nazario's messages all arrive at one personal mailbox through the same receiving infrastructure. `phishing_pot` samples come mostly from honeypot mailboxes and have redacted recipient addresses. Their receiving hops and `Authentication-Results` formats are therefore homogeneous, and scores tuned to them can overfit to one receiver. Keep the operator's own phishing in the benchmark partly to counter this.

Everything else fails for one of three reasons:

- **Extracted text only.** Every Kaggle, Zenodo and IEEE DataPort "phishing email" dataset checked ships CSV or Parquet fields, not messages. This includes the widely cited Nazario + SpamAssassin + Enron + CEAS merge.
- **Gated.** IWSPA-AP, the Cambridge Cybercrime Centre and APWG eCX all require an institutional agreement or membership. IWSPA-AP also normalized every URL to a placeholder and stripped HTML and base64, so even obtained data would fail.
- **Not phishing-labeled.** SpamAssassin, Enron-Spam and untroubled.org hold real messages, but they are general spam and ham.

## Comparison

| Corpus | Access | Format | Size / dates | Headers + MIME + links intact | Licence |
|---|---|---|---|---|---|
| [Nazario phishing corpus](https://monkey.org/~jose/phishing/) | Public HTTP | mbox, one file per year plus legacy files | 2.6–18 MB per year, 2015–2025; legacy 2005–2007; no published message counts | Yes, checked on `phishing-2025` and `20051114.mbox` | CC-BY-4.0 |
| [phishing_pot](https://github.com/rf-peixoto/phishing_pot/tree/49f63777126b0bdb9eb1f6e770a5c3f9df2b0306) | Public GitHub | One `.eml` per sample | 8,615 public files (~423 MB); 10,362 claimed including private; to April 2026 | Yes, checked on `sample-1.eml` and `sample-8000.eml` | CC BY-NC 4.0 |
| [Academic Torrents Nazario mirror](https://academictorrents.com/details/a77cda9a9d89a60dbdfbe581adf6e2df9197995a) | BitTorrent | `.eml` split of the legacy mboxes | 4,555 files, 37.5 MB, uploaded 2019 | Not checked; derived from header-intact mboxes | "No license specified" |
| [IWSPA-AP 2018](https://www2.cs.uh.edu/~rmverma/anti-phishing-pilot.pdf) | No public download; v2.0 needs ID and NDA | Body-only and full-header tracks | See the IWSPA-AP section | No: URLs, HTML, base64 and names were normalized or removed | Not public |
| [Cambridge Cybercrime Centre](https://www.cambridgecybercrime.uk/datasets.html) | Institution-signed agreement | Not published | Phishing 2005 on; 419 fraud 2001 on | Not stated publicly | Agreement; no commercial use |
| [APWG eCX](https://apwg.org/ecx) | Members, or research grant | API | Not published | Not stated publicly | Membership agreement |
| [SpamAssassin public corpus](https://spamassassin.apache.org/old/publiccorpus/readme.html) | Public HTTP | One file per message in bzip2 tarballs | 6,047 messages, 2002 to about 2005 | Headers "reproduced in full," some obfuscation; spam, not phishing | None stated |
| [Enron-Spam](http://www2.aueb.gr/users/ion/data/enron-spam/readme.txt) | Public HTTP | One file per message (`raw/`) | 33,716 messages, about 2006 | Not phishing-labeled; Enron headers reported sanitized | None stated |
| [untroubled.org](http://untroubled.org/spam/) | Public HTTP | 7z archives of raw mail | 1998 to present, daily | Real, often forged headers; spam, not phishing | Use without restriction |
| [Kaggle "Phishing Email Dataset"](https://www.kaggle.com/datasets/naserabdullahalam/phishing-email-dataset) | Kaggle | CSV | About 82,500 rows from 6 sources | No | CC BY-SA 4.0 |
| [Kaggle "Fraudulent E-mail Corpus"](https://www.kaggle.com/datasets/rtatman/fraudulent-email-corpus) | Kaggle | One concatenated text file | About 4,000 419-fraud messages | Not checked; fraud, not phishing | CC BY-SA 4.0 on Kaggle |
| [CLAIR fraud collection](https://aclweb.org/aclwiki/CLAIR_collection_of_fraud_email_(Repository)) | Email-gated form | Berkeley mbox | 2,978 messages, 2001–2007 | Not checked; 419 fraud, not phishing | CC BY-SA 3.0 US |
| [Zenodo MeAJOR](https://zenodo.org/records/18471483) | Zenodo | CSV + Parquet | 108,685 rows | No: tokenized and anonymized | CC BY 4.0 |
| [Zenodo Phishing-Email-Detection-Dataset](https://zenodo.org/records/17314806) | Zenodo | CSV | Merge of 9 corpora | No | CC BY 4.0 |
| [IEEE DataPort multi-source dataset](https://ieee-dataport.org/documents/multi-source-phishing-spam-ham-email-dataset-spf-url-and-structural-features) | Free account | Normalized CSV of features | Aggregate including Nazario and phishing_pot | No | Not confirmed |
| CEAS 2008 corpus | [Original host](https://plg.uwaterloo.ca/~gvcormac/ceascorpus/) returns 404 | Was per-message | 137,705 messages (secondary sources) | Survives only inside CSV merges | Not stated |
| UCI "phishing" datasets | Public | Feature CSV | e.g. [Website Phishing](https://archive.ics.uci.edu/dataset/379/website+phishing) | Not email at all | Varies |

## Jose Nazario's phishing corpus

The directory listing at [monkey.org/~jose/phishing/](https://monkey.org/~jose/phishing/) shows these files:

- Legacy mbox files: `phishing0.mbox`, 2005-06, 3.0 MB. `phishing1.mbox`, 2005-11, 4.0 MB. `phishing2.mbox`, 2006-08, 9.9 MB. `phishing3.mbox`, 2007-08, 19 MB.
- `20051114.mbox`, 3.9 MB.
- `private-phishing4.mbox`, 31 MB. It is publicly downloadable despite its name.
- Yearly files `phishing-2015` through `phishing-2025`.
- `LICENSE.txt` and `README.txt`, both dated 2026-02-20.

The [README](https://monkey.org/~jose/phishing/README.txt) calls the corpus hand-classified from Nazario's personal inbox and "not meant to be exhaustive but rather representative." It says the corpus may contain classification errors and should not contain malware. It also says: "Earlier mailboxes were anonimized (destination IPs and domain names) but later ones are not." [LICENSE.txt](https://monkey.org/~jose/phishing/LICENSE.txt) is the CC Attribution 4.0 International text.

I read the first few kilobytes of two files over HTTP range requests:

- **`20051114.mbox`**: `From ` separators, `Return-Path`, `Delivered-To` and a `Received` chain, with the destination domain redacted.
- **`phishing-2025`**: `Return-Path`, `Delivered-To: jose@monkey.org`, `Received` hops, `Authentication-Results` from `hostedemail.com`, `DKIM-Signature` and an HTML body.

Recent files therefore carry the authentication headers Angry Carp checks, and recipient addresses are not redacted.

Known problems:

- **No message counts.** The site publishes file sizes only.
- **Single receiver.** Every message comes from one inbox and one receiving path.
- **Dead links in old files.** URLs in the 2005–2007 files point to long-dead sites, a problem the IWSPA-AP authors also noted. That is harmless for offline link extraction, but those links cannot be checked against live lists.
- **Duplicates not documented.** The site says nothing about duplicate messages.

The [Academic Torrents copy](https://academictorrents.com/details/a77cda9a9d89a60dbdfbe581adf6e2df9197995a) is a 2019 `.eml` split of the legacy mboxes: 4,555 files with no licence stated. The live site supersedes it.

**There is no Nazario fraud corpus.** The live site has no 419 or advance-fee directory. The fraud corpus often paired with Nazario in papers is the [CLAIR collection of fraud email](https://aclweb.org/aclwiki/CLAIR_collection_of_fraud_email_(Repository)), contributed by Dragomir Radev in 2008 under CC BY-SA 3.0 US. The [Yale LILY page](https://yale-lily.github.io/downloads/fraud/index.html) gates it behind an email form and describes 2,978 mbox messages from 2001 to 2007. Kaggle's [`rtatman/fraudulent-email-corpus`](https://www.kaggle.com/datasets/rtatman/fraudulent-email-corpus) redistributes it as one 17 MB file, `fradulent_emails.txt`, under CC BY-SA 4.0 according to the Kaggle API. It is advance-fee fraud rather than credential phishing, and its header completeness was not checked.

## rf-peixoto/phishing_pot

The [README at `49f6377`](https://github.com/rf-peixoto/phishing_pot/blob/49f63777126b0bdb9eb1f6e770a5c3f9df2b0306/README.md) describes the collection as "real phishing samples collected via honey pots" and says it is not a template library. Samples come from the maintainer's honeypots and from contributors, who forward `.eml` files to a collection address. The README rejects `.msg` and `.pst` submissions.

Contributors must replace anything that identifies their honeypot address with `phishing@pot`, including inside base64 bodies and URL arguments. Expect scrubbed recipient addresses, and possibly re-encoded bodies. Sender headers and relay headers are left intact.

The Git tree at that commit holds 8,615 files under `email/`, named `sample-N.eml`, totalling 422,850,697 bytes. The README ends: "this is the last public commit of Phishing_Pot. New updates will only be shared with individual researchers. Total number of samples, including private ones: 10362."

Two samples were checked:

- **[`sample-1.eml`](https://github.com/rf-peixoto/phishing_pot/blob/49f63777126b0bdb9eb1f6e770a5c3f9df2b0306/email/sample-1.eml)**: `Return-Path`, a `Received` chain, and SPF, DMARC and `compauth` results, with a base64 HTML body.
- **[`sample-8000.eml`](https://github.com/rf-peixoto/phishing_pot/blob/49f63777126b0bdb9eb1f6e770a5c3f9df2b0306/email/sample-8000.eml)**: five `Received` hops ending at Outlook, `Authentication-Results: spf=fail`, a `Return-Path` and `multipart/mixed` with a `text/html` part, dated 2026-04-18.

Known problems:

- **Frozen.** Public updates have ended.
- **Non-commercial licence.** CC BY-NC 4.0 restricts redistribution in a commercial product. GitHub's licence detector does not recognize it.
- **Mostly one receiver.** Most samples arrived at Microsoft-hosted mailboxes, so receiver-side headers are Outlook-shaped.
- **Duplicates not documented.** Duplicate campaigns are not documented and were not measured.

## IWSPA-AP (anti-phishing pilot, IWSPA 2018)

The [overview paper](https://www2.cs.uh.edu/~rmverma/anti-phishing-pilot.pdf) is published in [CEUR-WS Vol-2124](https://ceur-ws.org/Vol-2124/). It defines two subtasks, a no-header one and a full-header one. Its Table 1 gives these counts:

| Track | Legitimate / phishing / total, train | Legitimate / phishing / total, test |
|---|---|---|
| No-header | 5,088 / 612 / 5,700 | 3,825 / 475 / 4,300 |
| Full-header | 4,082 / 501 / 4,583 | 3,699 / 496 / 4,195 |

Legitimate mail came from Enron, SpamAssassin and leaked-mail archives. Phishing came from university IT departments, Nazario's corpus, and synthetic mail generated with the Dada Engine.

The paper's preprocessing section disqualifies the data regardless of access:

- **Links removed.** The organizers normalized "all the URLs in both datasets" to a placeholder.
- **Content removed.** They removed "all base64 encoded text" and stripped leftover HTML tags after parsing bodies with an HTML parser.
- **Names normalized.** Organization, recipient and domain names were normalized.

The paper also notes that "the Enron dataset emails have abbreviated and sanitized headers."

The task repository [dasavisha/IWSPA-sharedtask](https://github.com/dasavisha/IWSPA-sharedtask/tree/21d4f7924ee781e795d356fd6e77a1a9064ef1a7) was last committed on 2018-03-03. It holds only two PDF files of sample messages, not the corpus. According to the research agent's reading, [Rakesh Verma's page](https://www2.cs.uh.edu/~rmverma/book.html) offers a later version 2.0. Access requires an institutional ID sent from an institutional address and a signed NDA.

## Cambridge Cybercrime Centre

The [datasets page](https://www.cambridgecybercrime.uk/datasets.html) lists these holdings:

- **Phishing emails**: sent to "a small set of email addresses" from 2005 onwards. The page says: "numerous duplicates so numbers are inexact, but contains up to 10000 emails per year until 2010 and around 1000 emails a year since then."
- **Advance-fee fraud emails**: from 2001, about 75,000 unique messages, with loan offers added in recent years.
- **General spam**: a spam collection, and an Abusix spam feed from July 2020.

The page does not describe format or header completeness.

The [process page](https://www.cambridgecybercrime.uk/process.html) states that "your institution needs to sign the Agreement." It also notes "significant restrictions on using our data for commercial purposes." The [recipient guide](https://www.cambridgecybercrime.uk/outGuide.html) requires recipients not to "use it for any commercial purpose" and says agreements are signed by a research office, rarely by the researcher. A solo, non-institutional project cannot sign up.

## APWG eCrime eXchange

[eCX](https://apwg.org/ecx) is APWG's member data exchange, accessed through an API. The [APWG/ecx repository](https://github.com/APWG/ecx) holds client code and API documentation, not data. Non-members can apply to the [Cybercrime Researcher Data Grant Program](https://apwg.org/membership/research), which is open to research centres, universities, multilateral organizations and NGOs. No public sample tier or raw-message bulk export is described. eCX is not a practical source for Angry Carp.

## Real messages without phishing labels

- **SpamAssassin public corpus.** The [readme](https://spamassassin.apache.org/old/publiccorpus/readme.html) lists `spam` (500), `easy_ham` (2,500), `hard_ham` (250), `easy_ham_2` (1,400) and `spam_2` (1,397), a total of 6,047 messages in bzip2 tarballs with one file per message. The readme says "all headers are reproduced in full," with some addresses and hostnames replaced by `spamassassin.taint.org`. The mail predates SPF, DKIM and DMARC, so there are no authentication results. It is general spam. Its `hard_ham` is a useful false-positive check for HTML-heavy legitimate mail, but it is not a phishing source.
- **Enron-Spam.** The [readme](http://www2.aueb.gr/users/ion/data/enron-spam/readme.txt) for Metsis, Androutsopoulos and Paliouras (CEAS 2006) describes 33,716 messages. The 16,545 ham messages come from six Enron mailboxes. The 17,171 spam messages come from SpamAssassin, Project Honey Pot and other collections. A `raw/` directory keeps original-form files. No phishing subset exists. The [MWiechmann/enron_spam_data](https://github.com/MWiechmann/enron_spam_data) mirror flattens it to a CSV.
- **untroubled.org.** The [spam archive](http://untroubled.org/spam/) is fed by bait addresses and has been updated daily since 1998. The maintainer warns that most messages "contain forged headers." The main bait domain expired in April 2018, and yearly volume dropped from 259.5 MB for 2017 to 19.0 MB for 2018. Forged headers make it a realistic stress test for header parsing. It has no labels, however, so it cannot serve as phishing ground truth without an operator labelling pass.

## Extracted-text datasets

These datasets ship extracted text or features, not messages, and none can test the parser or header checks:

- **[Kaggle `naserabdullahalam/phishing-email-dataset`](https://www.kaggle.com/datasets/naserabdullahalam/phishing-email-dataset).** The Kaggle API lists seven CSV files: `CEAS_08.csv`, `Enron.csv`, `Ling.csv`, `Nazario.csv`, `Nigerian_Fraud.csv`, `SpamAssasin.csv` and a merged `phishing_email.csv`, under CC BY-SA 4.0. The columns hold sender, recipient, date, subject, body and a label. It has no `Received` chain, authentication results or MIME structure.
- **[Zenodo MeAJOR](https://zenodo.org/records/18471483).** Two files, a CSV and a gzipped Parquet, hold 108,685 rows from TREC, Nazario and fraud mail. Addresses, URLs and IPs are replaced by tokens.
- **[Zenodo 17314806](https://zenodo.org/records/17314806).** Merged and balanced CSV files built from nine corpora.
- **[IEEE DataPort multi-source dataset](https://ieee-dataport.org/documents/multi-source-phishing-spam-ham-email-dataset-spf-url-and-structural-features).** A normalized CSV of SPF, URL and structural features derived from sources including Nazario and phishing_pot. It ships the features, not the messages.
- **UCI Machine Learning Repository.** Its "phishing" entries are website and URL feature tables. `Spambase` holds word-frequency vectors. None contains email messages.
- **CEAS 2008.** The [original host](https://plg.uwaterloo.ca/~gvcormac/ceascorpus/) returns HTTP 404. The corpus survives only inside CSV merges such as the Kaggle set above.

## Dead ends

- **MillerSmiles.** The site is live but shows rendered scam reports, not original messages. Its underlying database needs a commercial licence.
- **trailofbits/trailofphish.** The public repository ignores its `data/raw/` and `data/processed/` directories in Git, and both are empty. It publishes no messages.

## Verification limits

These were read directly in this session:

- **Nazario corpus.** The directory listing, README and licence, plus the first few kilobytes of `phishing-2025` and `20051114.mbox`.
- **phishing_pot.** The README, the licence, the recursive Git tree and two sample messages, all through GitHub's API and raw content at commit `49f6377`.
- **IWSPA-AP.** The paper's text and Table 1, extracted from the PDF, and the task repository's latest commit.
- **Cambridge Cybercrime Centre.** The datasets, process and guide pages.
- **Kaggle.** File lists and licences for both Kaggle datasets, through Kaggle's public API.
- **Dead host.** The 404 at the CEAS host.

These rely on reads by delegated research agents during the same session and were not re-fetched for the final text:

- Academic Torrents file counts and licence, apart from the licence label, which I re-checked.
- The Yale LILY and ACL pages for CLAIR.
- The Zenodo, IEEE DataPort, UCI, APWG and untroubled.org pages.
- The SpamAssassin and Enron-Spam readmes.
- The MillerSmiles and trailofphish findings.
- The IWSPA v2.0 access terms.

The Wayback Machine could not be fetched from this session. It was unnecessary, because the original Nazario site is live.

I did not download any full archive, torrent or yearly mbox. Nazario message counts, duplicate rates in either recommended corpus, and header completeness in the CLAIR, Enron-Spam and Academic Torrents copies were not measured. I requested access to no gated source.
