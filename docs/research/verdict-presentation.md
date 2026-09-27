# How to show a phishing result to a person

Researched 2026-09-27 for redesigning the terminal output, which led with "AI assessment required: concerns_detected" followed by long findings. Sources were gathered by search agents and are cited as found. Items marked "secondary" come from support pages or third-party descriptions rather than the vendor's own documentation.

The later [security-warning review](security-warning-redesign.md) revisits the
weak neutral-count display, reads Chromium and Rspamd implementations, and
distinguishes warning research from classification policy. Its recommendations
led to the current implementation.

## What email-security products show end users

| Product | Levels and wording | Number shown? | How reasons appear |
| --- | --- | --- | --- |
| Gmail (secondary) | Red "This message seems dangerous", yellow "Be careful with this message" | No | One plain sentence and a suggested action |
| [Microsoft Defender](https://learn.microsoft.com/en-us/defender-office-365/anti-phishing-policies-about) | Safety tips such as "You don't often get email from…" | No | One short tip |
| [Proofpoint warning tags](https://www.proofpoint.com/us/resources/solution-briefs/email-warning-tags-with-report-suspicious) | Named tags: "Newly Registered Domain", "Mixed Script Domain", "Impersonating Sender" | No | Tag name plus a short description |
| [Mimecast CyberGraph](https://mimecastsupport.zendesk.com/hc/en-us/articles/34000486458899) | "Needs Your Attention", "Could Be Suspicious", "Suspicious", "Dangerous" | No | Colour band with the level |
| [Sublime Security](https://docs.sublime.security/docs/attack-score) | Verdicts such as malicious, suspicious, likely benign | Score via API | "Top Signals": two to five reasons |
| [VirusTotal](https://docs.virustotal.com/docs/results-reports) | Clean, suspicious, phishing, malicious | Detection ratio (N of M vendors) | Each vendor's label |
| [urlscan.io](https://urlscan.io/blog/2025/07/14/ml-verdicts-experimental/) | Malicious, suspicious, benign | Score from -100 to 100 | Impersonated brand and category |

Patterns: end-user banners use one categorical verdict per email and no probability. Reasons are named signs, not model internals. Numbers appear in expert tools, and there they count something real (vendors) or come from a trained model.

## What usable-security research says

- Specific reasons beat generic warnings. Active warnings were heeded far more than passive indicators ([Egelman, Cranor and Hong, CHI 2008](https://dl.acm.org/doi/10.1145/1357054.1357219)). Explaining the concrete cue, such as a mismatch between link text and address, lowered click rates ([Greco et al., 2025](https://www.sciencedirect.com/science/article/pii/S092054892500011X)).
- Warning bypass rates varied substantially across browser interfaces in an observational study; this does not isolate wording or color as the cause ([Akhawe and Felt, USENIX Security 2013](https://www.usenix.org/conference/usenixsecurity13/technical-sessions/presentation/akhawe)). A controlled follow-up found improved adherence with a redesigned interface that emphasized the safe choice ([Felt et al., CHI 2015](https://research.google.com/pubs/archive/43265.pdf)).
  The authors recommend limiting how many warnings people see and minimising false positives, and not relying on extra clicks to deter users. The study measured browser interstitials, not email reports, so it informs how rarely a strong warning should appear rather than its exact design here.
- Warnings placed at the link work better than distant banners ([Petelka, Zou and Schaub, CHI 2019](https://dl.acm.org/doi/10.1145/3290605.3300748)).
- People tune out repeated identical warnings ([Anderson et al., CHI 2015](https://dl.acm.org/doi/10.1145/2702123.2702322)).
- Graded levels with tailored explanations helped people decide better than a single warning level ([TORPEDO, Volkamer, Renaud and Reinheimer, 2016](https://link.springer.com/chapter/10.1007/978-3-319-33630-5_12)).
- Numeric risk is understood better than vague words, but only when the number is accurate ([Bonner et al., systematic review](https://bmcmedinformdecismak.biomedcentral.com/articles/10.1186/1472-6947-14-76)). Frequent false alarms erode trust in warnings.

## Terminal output standards

- [Command Line Interface Guidelines](https://clig.dev/): human-readable output first, colour with intention, respect `NO_COLOR` and piped output.
- Security CLIs such as [Trivy](https://trivy.dev/docs/latest/configuration/reporting/), [Grype](https://oss.anchore.com/docs/guides/vulnerability/interpreting-results/), [osv-scanner](https://google.github.io/osv-scanner/output/) and [npm audit](https://docs.npmjs.com/cli/v10/commands/npm-audit) put one summary line first, label severity in text on every finding, and offer machine-readable output alongside.
- Never rely on colour alone. Pair it with a symbol and a word ([no-color.org](https://no-color.org/)).

## Applied to Angry Carp

- One verbal level per email, with no percentage until detection is tested against labelled mail.
- Each sign gets a short name and one plain sentence, and at most a few are shown before "and N more".
- Warning signs and notes are listed separately, and a suggested action always follows.
- Registrations, network records and coverage codes move behind a details option. JSON output stays unchanged for agents.
