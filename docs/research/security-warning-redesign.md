# Make the warning communicate the risk

Research date: 2026-09-27. This revisits the neutral-count terminal design after
Romano found its language too weak, its sign-in advice misleading, and its Google
redirect explanation difficult to understand. These are recommendations for the
next design. The subsequent implementation is recorded in the
[terminal spec](../planning/specs/terminal-output.md) and
[analysis contract](../email-analysis.md). Its narrow combination rule uses
concealed address characters, Google SAML and a recipient lookalike on one link;
it does not require subject stuffing.

## What is wrong with the current output

The display presents individual findings but leaves the reader to work out how
they fit together. A count gives a workload, not an assessment. Leading with a
statement that the findings do not prove phishing weakens the warning before the
reader learns what happened. A specific uncertainty, such as an unexamined
redirect destination, is more useful than repeating that caveat for every sign.

The generic advice to open a service before signing in introduces an unnecessary
login task. Remove this generic advice block. The warning should explain the
risk without asking the reader to visit, test or follow a sign-in flow.

The Google note describes implementation machinery instead of explaining the
security consequence. A more useful explanation is that a link beginning on
Google can send the user to a separately configured login page. Google documents
that administrators configure an identity provider's sign-in URL in a SAML
profile. Recognizing such a profile does not reveal its destination or owner.
[Google Workspace configuration](https://knowledge.workspace.google.com/admin/apps/setting-up-sso)

The invisible-character finding needs context too. A long padding run in an
account-security subject and concealed spelling in a sign-in link deserve
prominence. Ordinary soft hyphens and characters used in natural-language text
or emoji must not receive the same interpretation merely because they are
invisible. This distinction is already partly present in Angry Carp's findings;
the display currently does little to explain it.

## What the warning research establishes

*Alice in Warningland* is empirical research, not a formal warning standard.
Its browser telemetry shows that warnings can affect behavior and that bypass
rates differ substantially. The cross-browser comparison is observational;
it does not isolate color or wording. Its discussion recommends putting
decision-critical information on the main warning rather than relying on
optional detail links. It supplies no anomaly-count threshold for email verdicts.
[USENIX 2013 paper, sections 4–7](https://www.usenix.org/system/files/conference/usenixsecurity13/sec13-paper_akhawe.pdf)

The controlled follow-up *Improving SSL Warnings* found that revised text alone
had a small adherence change, while a redesigned interface with a prominent
safe choice had a much larger one. Yellow performed worse than gray in that
particular experiment; red versus yellow was not tested. Comprehension remained
difficult. These results argue for testing the whole warning, not assuming that
stronger color or shorter text solves it.
[CHI 2015 paper, Table 5 and limitations](https://research.google.com/pubs/archive/43265.pdf)

Both concern browser decisions before navigation. Angry Carp analyzes messages
and does not block navigation, so it cannot inherit their effect sizes. Reducing
repeated caveats inside one report is an editorial recommendation here, not an
effect measured by these studies. Warning-fatigue results concern repeated
warning exposure, not a controlled comparison of our sentences.

For comparison, WCAG provides a normative rule that color cannot be the sole
carrier of information. It does not assign phishing severity to red or yellow.
Use that principle in the CLI without claiming a complete WCAG assessment.
[WCAG 2.2, use of color](https://www.w3.org/TR/WCAG22/#use-of-color)

## Established warning interfaces

### Firefox: plain risk statements with specific uncertainty

Mozilla's redesign puts the risk early, uses concrete consequences, and keeps
technical detail secondary. It does not require certainty before warning. Its
2019 guidance uses yellow for potential risks and red for errors or threats;
there is no universal rule that yellow is ineffective. The work included user
studies, so copying a palette alone would not reproduce its evidence.
[Mozilla's design account](https://blog.mozilla.org/ux/2019/03/designing-better-security-warnings/)

For Angry Carp, adopt the clear threat explanation and information hierarchy.
Do not claim the browser studies tested terminal output. Remove the comment
that rules out red because it would imply a confirmed attack: that is our own
interpretation, not a requirement established by these sources.

### Chromium: classify first, then select warning content

Read from the existing temporary Chromium checkout at commit
`fcd1720dfbc767af07055b27f303207fab09c45d`:

- [`SafeBrowsingLoudErrorUI::PopulateStringsForHtml`](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/security_interstitials/core/safe_browsing_loud_error_ui.cc#L74-L126)
  switches on an existing threat reason. It fills named fields for the heading,
  explanatory paragraphs, primary action and override policy.
- [`PopulatePhishingLoadTimeData`](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/security_interstitials/core/safe_browsing_loud_error_ui.cc#L281-L294)
  sets the phishing state and selects phishing-specific strings.
- [The strings](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/security_interstitials_strings.grdp#L246-L288)
  name a dangerous site, describe credential and software risks, and explain
  the Safe Browsing finding. They do not establish the verdict by counting
  paragraphs or examining their English wording.
- [The command handler](https://github.com/chromium/chromium/blob/fcd1720dfbc767af07055b27f303207fab09c45d/components/security_interstitials/core/safe_browsing_loud_error_ui.cc#L128-L169)
  handles the browser's navigation state and refusal to proceed. This lifecycle
  is specific to an interstitial controlling navigation, which Angry Carp does
  not do.

Reuse judgment: borrow structured warning content and explicit threat reasons.
Do not port the C++ browser controller, navigation handling, reporting preferences
or localized-string infrastructure. The useful small translation is a typed
presentation object whose role selects its style. Classifying already-rendered
English lines with prefix checks is not this pattern. No Chromium code or strings
were copied into the implementation during this research. Chromium's repository
license is BSD-style; an actual source adaptation would need its notices.

### Rspamd: combinations have explicit rules

Read from the existing temporary Rspamd checkout at commit
`763b21fbd5691ffca33cadd4de5c4394910d6a03`:

- [`composites.conf`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf/composites.conf#L17-L87)
  expresses conjunctions, alternatives and exceptions between named signals.
  Its compromised-WordPress phishing rule is one example. Forwarding exceptions
  demonstrate why several authentication problems do not automatically mean
  several independent reasons to distrust a message.
- [Composite evaluation](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/src/libserver/composites/composites.cxx#L938-L979)
  tracks checked and matched state and inserts a matched composite once. The
  engine also has symbol/weight removal policies, expression parsing and metric
  integration. These are dependencies of a full port, not free-standing UI code.
- [`actions.conf`](https://github.com/rspamd/rspamd/blob/763b21fbd5691ffca33cadd4de5c4394910d6a03/conf/actions.conf#L16-L21)
  uses configured score thresholds. These scores are not a count of findings and
  cannot be transplanted as Angry Carp's phishing probabilities.

Reuse judgment: borrow explicit, named combinations with exceptions and retained
evidence. Do not port the expression engine or scores for one combination rule.
A small pure function over our existing evidence would need no shared mutable
state, locks or parser. This source does not establish a ready-made detector for
our Google delegation case. No Rspamd code was copied here; any later adaptation
must check the specific files' notices and the repository's Apache-2.0 license.

## Recommended next design

Separate the assessment from its typography. A warning state should select its
heading, explanatory content and style. Presentation must not invent a verdict
from the count, or derive severity by matching English output strings.

For the reviewed attack pattern, investigate an explicit combination of:

1. Substantial hidden-character stuffing in relevant, unquoted message content.
2. A sign-in link whose suggested account uses a lookalike recipient domain.
3. A recognized sign-in redirect, with hidden address characters where present.

Correlate link signals on the same link, and keep message and quotation contexts
separate. Do not combine a benign company login with a suspicious URL quoted from
an unrelated forwarded message. Repeated observations of the same signal must
not count as independent evidence. Successful authentication does not cancel
this pattern, because the claimed deception is in message content and links.

This is a candidate rule to validate, not a calibrated classifier or a rule
already provided by USENIX, Chromium or Rspamd. A human assessment of this case can
say likely phishing without claiming the final destination was inspected. A
product verdict needs the named rule and its tests, rather than a number of
exclamation marks. A recognized SSO link alone should remain distinguishable
from this combined pattern.

A proposed display for that combination, once the classification rule exists:

```text
WARNING: Likely phishing

Hidden characters and a lookalike sign-in address match a phishing pattern.

WHY THIS WAS FLAGGED
  The subject contains a long run of invisible characters.
  The sign-in link suggests an address that imitates the recipient's.
  The Google link can lead to a separately configured login page.

The redirect destination was not checked.
```

This is a design example, not current output or a template for every finding.
Use the retained counts in real output. The synthetic demo's count is not the
private case's count. No real recipient address, profile identifier or email
body belongs in this document.

The unknown destination remains a specific limitation, but the SSO explanation
belongs with the combined warning rather than under a relaxed side-note heading.
For SSO without correlated concerns, explain that normal company sign-in uses
this mechanism too. Neither explanation should claim a configured page was
visited or that its operator has been identified.

Suggested visual policy: bold red for an explicit likely-phishing assessment,
a separate caution style for suspicious evidence needing assessment, and a
clearly named incomplete-check state for lookup or parsing failures. Text must
carry the meaning without color. This is a proposed local policy, not a measured
finding that red outperforms yellow in our terminal.

Before shipping, test the known synthetic attack, benign SSO mail, soft hyphens,
legitimate Unicode, repeated findings, quoted attacks, different links with
uncorrelated signals, authentication passes, and incomplete checks. Preserve
recorded evidence IDs and disclose which rule produced the assessment. Any
change to shared assessment policy or machine output needs an explicit contract;
it must not be hidden in the color helper.
