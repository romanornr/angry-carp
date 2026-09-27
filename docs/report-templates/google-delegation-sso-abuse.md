# Google delegation and SSO abuse report template

Use this template for suspected abuse of a Google-generated delegation
notification containing a Google SSO link. It adapts a previously submitted
report's structure. It contains no case evidence and does not establish
abuse, ownership, or the correct intake for a new case.

Create the completed copy in private case storage. Replace bracketed fields
with reviewed evidence and delete unsupported paragraphs. Keep the source
email unchanged. Follow the [report-preparation workflow](../report-preparation.md)
before approving a submission. This template does not send anything.

## Choose the intake and evidence

The [Gmail account abuse form](https://support.google.com/mail/contact/abuse)
was checked on 2026-09-27. It covers reported Gmail accounts, not every Google
Workspace or SSO configuration. Recheck its scope before use. If the evidence
identifies only an SSO profile, establish the appropriate Google intake
instead of guessing an account to fit this form.

The form requests a reply address, one reported account, complete headers,
and the message body. It also offers subject, explanation, and an impersonation
choice. Review every field for disclosure. A header extract or redacted body
is not the complete evidence requested. If full disclosure is inappropriate,
state the limitation and resolve an acceptable route before calling the
package ready. Google discourages duplicate submissions.

Distinguish these identities in the report:

- The automated notification sender.
- The account that the invitation names as offering delegation.
- The recipient of the invitation.
- The operator of the selected SSO configuration, if established.

These roles may belong to different parties. An invitation naming an account
supports asking Google to investigate its role; it does not prove that the
account owner intended the abuse. Do not enter Google's automated sender as
the reported Gmail account merely because it appears in From.

Retain an approved resource identifier that Google can investigate. An opaque
`sso_profile` may be useful for locating the configuration. Review it
separately from recipient addresses, `login_hint`, invitation action tokens,
and other private query values. Do not automatically treat it as public or as
an account-access secret. If withheld, say so and identify the alternative
evidence supplied. A generic `google.com/accounts/samlredirect` URL does not
identify a particular profile or destination.

## Suggested report title

```text
Suspected phishing through a Gmail delegation invitation and Google SSO link
```

Use a subject field only if the selected intake provides one. Keep private
identifiers out of this title. For an existing case, retain its approved
reference and reply instructions instead of starting a duplicate report.

## Explanation to adapt

The following is proposed context text. It is not a substitute for the
intake's evidence fields. Each paragraph requires case-specific support.

```text
Please investigate suspected abuse of a Gmail delegation invitation naming
[INVITATION_ACCOUNT], received on [DATE_AND_TIME_WITH_TIMEZONE]. The message
was sent under [AUTOMATED_NOTIFICATION_SENDER]. The account named in the
invitation is the account I am asking you to investigate; please verify its
role from your records.

The warning says [BRIEF_DESCRIPTION_OF_THE_CLAIMED_ACCOUNT_ACCESS]. Later,
the invitation says [BRIEF_DESCRIPTION_OF_THE_ACTUAL_DELEGATION_OFFER].
These statements describe opposite directions of mailbox access.

The warning directs the recipient to [REVIEWED_DEFANGED_HOST_AND_PATH].
Local inspection found a Google SAML redirect with a profile selector.
The resource identifiers approved for this report are [IDENTIFIERS_OR_AN
EXACT_REFERENCE_TO_THE_INCLUDED_EVIDENCE].

[OPTIONAL: The original hostname contains [ESCAPED_CODE_POINT], which local
URL parsing removes. The resulting hostname is [NORMALIZED_HOST].]

[OPTIONAL: The login_hint domain is [ORIGINAL_DOMAIN_SPELLING] and resembles
[RECIPIENT_DOMAIN]. The comparison preserves the original letter case.
This does not establish that the hint domain operates the SSO profile or
hosts its destination.]

[OPTIONAL: The [SUBJECT_OR_BODY] contains [COUNT] default-ignorable characters
among [TOTAL] code points, including [ESCAPED_CODE_POINTS]. This obscures the
message's presentation.]

[OPTIONAL: The supplied headers report [AUTHENTICATION_RESULTS]. These are
header claims, not fresh cryptographic verification. The concern is how the
notification is being used, not a claim that authentication failed.]

[INVESTIGATION_LIMITS_IN_ORDINARY_LANGUAGE]

Please investigate the invitation activity and referenced SSO configuration,
and restrict any activity you confirm is abusive. The supplied evidence is
[EXACT_DESCRIPTION_OF_INCLUDED_HEADERS_BODY_AND_FILES]. I have withheld
[OMITTED_VALUES_OR_NONE]. [EXPLAIN_ANY_EFFECT_ON_RESOURCE_IDENTIFICATION.]
```

Keep the direction-of-access paragraph only when both statements are present.
Do not claim display-name injection unless the originating field and rendering
behavior have been established. A valid SAML flow alone is not phishing evidence.

For investigation limits, use a sentence that describes what actually happened:

```text
I haven't followed the redirect, so I don't know which site it leads to.
```

Use first person only if it accurately represents the approved reporter. If the
recipient clicked but the reporting tool did not, an alternative is:

```text
The recipient reports clicking the link. This investigation did not follow
the redirect, so I cannot identify its destination from the retained evidence.
```

Never substitute either sentence for a known observation of the destination.
Do not assert that a login page, credential theft, or destination ownership was
observed when it was not.

## Private field worksheet

Complete this worksheet beside the exact outgoing payload. Do not paste the
worksheet or these instructions into the form.

| Item | Private value or evidence reference |
| --- | --- |
| Verified intake and date checked | [URL_AND_DATE] |
| Approved reply identity | [REPORTER_CONTACT] |
| Account under investigation and basis | [ACCOUNT_AND_INVITATION_EVIDENCE] |
| Original email Message-ID | [VALUE_OR_WITHHELD] |
| Receipt time and timezone | [TIME] |
| Header evidence and redactions | [EXACT_FILE_OR_FIELD_CONTENT_REFERENCE] |
| Message body and redactions | [EXACT_FILE_OR_FIELD_CONTENT_REFERENCE] |
| Email subject as supplied | [VALUE_OR_DISCLOSED_COPY] |
| SSO profile disclosure | [INCLUDED_VALUE_OR_WITHHELD_AND_REASON] |
| Link evidence | [EXACT_INERT_TEXT_OR_LABELED_REDACTED_COPY] |
| Included attachments | [ACTUAL_FILENAMES_OR_NONE] |
| Previous report | [CASE_REFERENCE_AND_DATE_OR_NONE] |

An email Message-ID differs from a mailbox connector's internal message or
thread ID. Keep the latter out of the payload unless specifically needed and
approved. Never include action tokens just to make a report look complete.
State when redactions prevent identification instead of presenting a shortened
URL as the original. Do not promise files that are unavailable or not approved.

After submission, record the time, actual destination, approved payload digest,
observed confirmation, and any reference number privately. A submission
confirmation does not establish provider agreement or enforcement. If the send
outcome is uncertain, check the existing submission before retrying.
