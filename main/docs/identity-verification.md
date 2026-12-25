# Identity verification launch gate

## Current product behavior

- Citizen Aadhaar verification is unavailable and optional. The API does not accept Aadhaar numbers or OTPs, and the start endpoint returns `503` until a compliant integration is deliberately implemented.
- Lawyer enrollment details are submitted for manual review. Only profiles approved after recording an official State Bar Council roll match or direct Council confirmation appear in the lawyer directory. This is an Adhikaar.AI review, not an automated Council check.
- Do not describe either flow as automated or government-approved unless that exact status is supported by the live integration and evidence.

## Aadhaar requirements to resolve before implementation

UIDAI distinguishes Aadhaar authentication from offline verification. An Aadhaar number plus OTP is an authentication flow; it must not be recreated as a normal form in Adhikaar.AI. UIDAI's Offline Verification Seeking Entity (OVSE) material describes an application/registration route and says offline verification cannot be performed on behalf of another entity. Therefore, do not assume that an identity vendor can simply verify Aadhaar on Adhikaar.AI's behalf. Obtain written confirmation of the applicable UIDAI route and the startup's eligibility before selecting an integration.

Official starting points:

- [UIDAI Offline Verification Seeking Entity (OVSE)](https://www.uidai.gov.in/en/ovse)
- [UIDAI OVSE registration and FAQs](https://ovse.uidai.gov.in/)
- [UIDAI regulations](https://www.uidai.gov.in/en/about-uidai/legal-framework/regulations.html)
- [UIDAI authentication overview](https://uidai.gov.in/en/about-uidai/unique-identification-authority-of-india/about-uidai/authentication.html)

Before enabling any Aadhaar-based route:

1. Have Indian privacy and Aadhaar counsel confirm the legal basis, required registration/authorisation, permissible data flow, and whether the intended verification is necessary for this service.
2. Confirm the integration's authorisation and responsibilities in writing with UIDAI and/or the provider. Confirm that the exact service may be used for Adhikaar.AI's use case.
3. Keep Aadhaar numbers, OTPs, biometrics, Aadhaar images, and raw credentials out of Adhikaar.AI request bodies, logs, analytics, database rows, and support tools. Prefer a UIDAI-approved hosted/provider flow that returns the minimum result needed.
4. Before redirecting, show a clear notice describing the party performing the check, purpose, data shared, retention, consequences, and a viable alternative. Obtain and record the required consent.
5. Define retention, deletion, access controls, incident response, and user grievance handling before storing a verification result or provider reference.

## Lawyer enrollment checks

Section 17 of the Advocates Act assigns each State Bar Council the duty to prepare and maintain its roll of advocates ([India Code, Advocates Act 1961](https://www.indiacode.nic.in/bitstream/123456789/1631/1/A1961_25.pdf)). Collect only the State Bar Council and enrollment identifier needed for review. Restrict access to platform reviewers and record the review source, source reference, decision, reviewer, timestamp, and reason. Approval requires matching the applicant's name and enrollment identifier against the relevant Council's official roll and checking current enrollment status, or obtaining direct confirmation from that Council. A self-reported number or unverified document is not enough. If no reliable source is available, request more information rather than marking the lawyer verified. A manual check must not be described as automated or as a direct verification by the Bar Council. Provide a review note and a resubmission path for rejected or incomplete submissions.

## Release checklist

Platform staff can look up an approved profile by account ID on the verification admin page and revoke approval with a reason and evidence reference. Use a reason suitable for sharing with the lawyer. Revocation removes the profile from discovery and blocks new connection requests. Revoked lawyers lose access to requests and message history. Messaging pauses for both parties, and citizens retain read access to their own history. A fresh approval restores access to existing connections. The lawyer may resubmit their enrollment details for a new decision, and the review history records the revocation.

- [ ] Approved UIDAI route and provider scope documented; or Aadhaar verification remains unavailable.
- [ ] Consent and alternative verification flow reviewed by Indian counsel.
- [ ] Data map, provider agreement, retention period, and deletion behavior completed.
- [ ] Production secrets and provider callback/signature checks configured and independently reviewed.
- [ ] Successful, rejected, expired, cancelled, and provider-outage paths verified without exposing raw credentials.
- [ ] Privacy notice and support/grievance details match the shipped data flow.
- [ ] Lawyer-review access is limited to authorized platform staff and all decisions are auditable.
