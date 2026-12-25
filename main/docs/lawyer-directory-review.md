# Lawyer directory launch review

## Changes made

- Removed the unused hard-coded lawyer directory examples. They contained invented names, biographies, experience, fees, case counts, win/loss records, ratings, and contact details.
- Removed case totals, win rates, and rating widgets from citizen-facing directory cards. The directory now shows profile fields actually returned by the API.
- Removed case histories and outcome summaries from `GET /api/lawyers/:id`. Lawyer-entered case entries remain available only to the lawyer who entered them through the authenticated dashboard API.
- Changed the directory status label to **Enrollment reviewed**. It describes the scope of the manual enrollment-ID review; it does not endorse profile claims or case outcomes.
- Lawyer approvals now require reviewers to record the relevant State Bar Council source type and a source URL/reference. The API refuses approval when no reliable official source is available, and the source is retained in the admin audit history.
- Lawyer subscription tier remains excluded from directory order. Directory position must not be sold as a paid benefit.

## Production release gate

- Public lawyer discovery, individual public profile lookup, and new citizen-to-lawyer connection requests are disabled in production by default. Set `LAWYER_DIRECTORY_ENABLED=true` only after Indian counsel has reviewed the directory, profile content, fees, enrollment-review wording, and connection workflow and required moderation/complaint handling is staffed. Local development remains available by default. This flag is a release control, not a compliance certification.

## Legal review still required before public launch

The Ministry of Law and Justice's August 2024 parliamentary reply says the BCI considers Rule 36's prohibition on advertising and solicitation applicable to online platforms and describes enforcement directives. That makes the product's searchable advocate profiles, contact/connect flow, profile text, fees, and ordering a launch gate for Indian counsel; this note is not a legal conclusion about the product's compliance. See the [Ministry of Law and Justice reply published by PIB](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2043470&lang=2&reg=48) and the [BCI Rules page](https://www.barcouncilofindia.org/info/bci-rules).

- [ ] Indian counsel reviews whether the directory, search filters, profile descriptions, consultation fees, and connection requests are permitted and what changes are needed under current BCI rules and directions.
- [ ] Counsel confirms the permitted scope and wording for enrollment review, including how staff verify an enrollment identifier and handle expired, suspended, or disputed credentials.
- [ ] Apply the updated `lawyer_verification_reviews` schema to production before enabling the review flow, and validate the source-reference fields with reviewers.
- [ ] Add a profile-content review and complaint/takedown workflow before lawyer-written descriptions are made public.
- [ ] Do not publish lawyer-submitted case names, parties, outcomes, win rates, client references, testimonials, or comparative/superiority claims unless counsel approves the exact use and privacy/confidentiality safeguards.
- [ ] Before enabling any lawyer payment tier, have counsel review whether its features, fees, or visibility could amount to advertising or solicitation. Paid ranking remains disabled.
