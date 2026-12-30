# Data retention operations register

This is an engineering register, not the public privacy notice or legal advice. Before onboarding real users, the operator must confirm provider retention settings and have Indian privacy counsel review the public notice against the production deployment.

## Automated expiry cleanup

| Data | Product expiry | Physical cleanup |
| --- | --- | --- |
| Email-verification action tokens | Invalid after 24 hours | Expired token rows are deleted at API startup and hourly while the API process is running. |
| Password-reset action tokens | Invalid after 1 hour | Expired token rows are deleted at API startup and hourly while the API process is running. |
| Rate-limit buckets | Their indexed `expires_at` is set to twice the configured attempt window | Expired rows are deleted at API startup and hourly while the API process is running. Cleanup uses indexed batches of up to 1,000 rows and processes at most 10 batches per table per run. A larger backlog needs later runs. |
| Login sessions | Session cookie lifetime is 7 days | `connect-pg-simple` prunes expired sessions on a 15-minute interval while the API process is running. |
| AI request reservations | Hold allowance for up to 5 minutes | Removed after a completed or failed answer, with expired rows removed by startup and hourly cleanup. Only completed answers count toward monthly usage. |
| Redeemed pilot invitation codes | Can be used once | The database retains only the redeemed code hash, without an email or account ID, to prevent reuse after account deletion. The operator removes expired or redeemed invitation configuration from the API environment. |
| Terms acceptance and Privacy Notice acknowledgment | Retained while the account exists | Signup and stale-version sign-in record document versions with database timestamps; rows cascade on account deletion. Confirm whether any contract or legal requirement calls for longer retention before launch. |
| In-app support requests and status events | Retained while the account exists | Deleted through the user foreign-key cascade when the account is deleted. Confirm whether any complaint category must instead be preserved for a statutory period before launch. |

Expiry checks protect token and session use immediately; physical deletion is asynchronous. On a sleeping or stopped service, cleanup waits until the API starts again. Database deletion also does not define when provider backups or point-in-time recovery copies expire.

## User content and account deletion

Users can delete conversations from the product. Account deletion removes the account's primary-database records, support requests and status history, and owned object-storage uploads. Requests are blocked when wallet/payment records or an active paid plan require review. Object deletion failure leaves the account available so the deletion can be retried. Cleanup lists active objects on Neon and R2 and object versions on supported S3 and GCS endpoints. Provider soft-delete, holds, backup policies, and database recovery copies may delay physical erasure. Confirm the provider's actual timelines and publish them before launch. See [object-storage.md](./object-storage.md) for required permissions and provider limits.

Staging uses a signed Razorpay webhook endpoint and sandbox subscription records. Merchant event delivery still needs verification. The test workflow stores provider identifiers, agreed prices, checkout links and verified period evidence. Keep access restricted and remove synthetic test bindings after confirming termination and no captured charges. Before enabling payments, define retention for invoices, refunds, disputes, tax/accounting evidence, support cases, and reconciliation data with the payment provider, accountant, and counsel. Do not silently erase records that must be retained by applicable law.

## Launch items that remain unconfigured

- Confirm and publish the actual database backup / point-in-time recovery retention and object-storage version/deletion behavior.
- Set and verify request-log retention in the hosting provider. Application request logs omit query strings and request bodies, but infrastructure logs are controlled separately.
- The chat composer asks users to remove personal identifiers and confidential facts. The API rejects common labelled Aadhaar and PAN numbers, OTPs, UPI PINs, payment keys, database URLs with credentials and assigned secrets before quota reservation, message storage, or AI forwarding. It excludes matching prior messages from model context and rejects matching model replies before delivery, storage and usage accounting. This limited pattern check may miss other credentials or personal details. Users should anonymize their question before sending.
- Select AI, email, identity, and payment vendors; verify their processing locations, retention, training use, deletion controls, and contractual terms. Production AI prompts remain blocked until `AI_PROVIDER_PRIVACY_REVIEWED=true` is set after review.
- Confirm whether the deployed service is subject to additional intermediary or other record-preservation requirements; do not assume classification from the product name.
- Replace dummy privacy and grievance contact details and publish a counsel-reviewed privacy notice that matches the selected provider settings.
- Confirm whether the service is an intermediary and implement the applicable IT Rules' current grievance timelines and three-month user notices before onboarding. The 2026 amendment is effective from 20 February 2026.
- Confirm whether the service is an e-commerce entity and prepare the expanded public contact, ranking-parameter, sponsored-listing, and dark-pattern disclosures due from 1 January 2027 under the notified Consumer Protection (E-Commerce) amendment.
- The app now has an authenticated support request form, owner-only tracking, an admin queue, public status replies, and an append-only status event history. Production intake is disabled until `SUPPORT_INBOX_EMAIL` is configured. Appoint and monitor support and grievance contacts, apply the support schema, verify notification delivery, and confirm that account deletion and retention meet any applicable complaint-record duties before public launch.

The current public privacy page is marked as a draft and must not be represented as finalized until these deployment-specific items are settled.
