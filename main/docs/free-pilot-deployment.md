# Free pilot deployment

The repository includes a Render Blueprint at `render.yaml`. It builds the existing Adhikaar.AI UI and API into one service, so browser sessions stay same-origin. It uses the existing Neon PostgreSQL database and the S3-compatible object-storage adapter.

The Blueprint runs a frozen install with the pnpm version pinned in `package.json`. It keeps build-time dependencies available while the service environment uses `NODE_ENV=production`, then starts the compiled API with Node. The staging service uses Singapore to match the selected Neon region. Service auto-deploy is off so later releases can apply database migrations before manually deploying the matching commit. Confirm the first deploy on Render from the intended Git branch before sharing the pilot URL.

## Create the pilot

1. Use the private Neon `adhikaar-assets` bucket or create an R2 bucket with a scoped S3 token. [Object storage setup](./object-storage.md)
2. Connect the GitHub repository to Render and set the Blueprint Path to `main/render.yaml`. The service root in that file is `main`, which is where the workspace lockfile and package manifests live. [Render Blueprint setup](https://render.com/docs/infrastructure-as-code)
3. Enter the required secret values in Render when prompted:
   - `DATABASE_URL`: the Neon connection string.
   - `RESEND_API_KEY`, `AUTH_EMAIL_FROM`, and `AUTH_PUBLIC_URL`: a Resend API key, sender on a verified sending domain, and the public HTTPS app origin. Use the Render hostname or a custom HTTPS origin in `CORS_ALLOWED_ORIGINS`. Production rejects the Resend test sender and URLs with paths. Verify live mailbox delivery before opening signup.
   - `SUPPORT_INBOX_EMAIL`: an actively monitored mailbox. The production in-app support endpoint remains disabled until this is set; the staff queue is at `/admin/support`.
   - `LEGAL_DOCUMENTS_FINALIZED`: leave as `false` while the legal pages contain placeholders or draft language. After Indian counsel approves the final copy, publish that copy, update the version identifiers and `LEGAL_DOCUMENTS_PUBLISHED` in `lib/api-zod/src/legal-acceptance.ts`, and deploy matching web and API builds. Set `LEGAL_DOCUMENTS_FINALIZED=true` after verifying the published pages and contacts. Production signup requires both the published build and this setting.
   - `AI_INTEGRATIONS_OPENAI_BASE_URL` and `AI_INTEGRATIONS_OPENAI_API_KEY`: an HTTPS OpenAI-compatible provider endpoint and key supported by the current server integration.
   - `AI_PROVIDER_PRIVACY_REVIEWED`: leave as `false` until the selected provider and any proxy/subprocessors have documented prompt retention, model-training use, processing region, deletion controls, and contractual terms. Set to `true` only after the public privacy notice accurately names the provider and its handling. Production AI requests are rejected before storage or forwarding while this is false.
   - `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`: the chosen object storage endpoint, region, and credentials. For Neon map the corresponding AWS values as described in the storage guide.
4. Deploy and verify both the website root and `/api/healthz`. The health endpoint checks that every table and column referenced by the current Drizzle schema exists in the active PostgreSQL schema. It returns `503` and logs the missing table/column names if the deployed database is behind. This is read-only and does not run migrations.
5. If you attach a custom domain, add its exact HTTPS origin to `CORS_ALLOWED_ORIGINS`. The Render hostname and Capacitor origins are allowed by the application automatically.
6. Before building native store packages, set `VITE_API_BASE_URL` to the deployed HTTPS service URL and run the mobile sync steps in [mobile-release.md](./mobile-release.md).

Review [data-retention-operations.md](./data-retention-operations.md) before onboarding users. It records the app's token, rate-limit and session expiry cleanup and the provider retention settings that still need confirmation.

## Verify the staging release

From the app workspace, run `node scripts/check-pilot-deployment.mjs https://your-staging-host` after deploying. Add the intended full Git commit SHA as a second argument to require the health response to report that exact Render revision. The read-only check verifies the app shell, JavaScript bundle, database readiness, pilot signup and lawyer discovery gates, anonymous session and cache behavior, blocked foreign origins, and Android and iOS login preflights. The first HTTPS request allows up to two minutes for a cold start; later checks use 15-second deadlines. Run device sign-in and email delivery checks separately.

The Blueprint starts with public signup closed. After the legal, support, and verification email settings are ready, generate one random code for each tester on a trusted machine:

```sh
node -e 'const c = require("node:crypto"); const code = c.randomBytes(24).toString("base64url"); console.log(code); console.log(c.createHash("sha256").update(code).digest("hex"));'
```

Set the server-only `PILOT_SIGNUP_INVITES` variable to comma-separated `email=hash` entries using the second line of each command result. Send each tester their code (the first line) and the signup URL privately. Account creation redeems the code once. If email delivery fails, the tester can resend verification. Remove the entry after registration or when withdrawing an invitation. Issue a new code for a tester who needs to register again after deleting their account. Rotate any codes distributed before the redemption migration because those earlier uses were not recorded. Set `PUBLIC_SIGNUP_ENABLED=true` when opening registration to everyone.

Use a separate Neon database and synthetic accounts for this check. Open `/` and load `/auth` directly to verify that the API serves the web app and its assets. Confirm `/api/healthz` returns HTTP 200 after applying migrations. While legal documents are still in draft, confirm `/api/auth/signup-status` reports `available: false` and a valid signup attempt returns HTTP 503 without creating an account.

For the optional authenticated smoke check, set `PILOT_SMOKE_EMAIL` and `PILOT_SMOKE_PASSWORD` in the local process environment for a disposable, email-verified Free account without staff privileges that has accepted the current documents. The default is an unverified citizen. Use a disposable account with no wallet balance, transaction history, or support requests. Set `PILOT_SMOKE_ROLE=lawyer` and use a lawyer account that has not submitted enrollment details to check the lawyer route. Both checks confirm that the enrollment and support staff queues are restricted. Run the same verifier against HTTPS. Set `PILOT_SMOKE_CLIENT=android` or `PILOT_SMOKE_CLIENT=ios` to exercise authenticated HTTP requests with the corresponding native origin. Verify cookie persistence separately in the native app. The verifier checks cookie flags, plan access, disabled Aadhaar verification, plan upgrades, that disabled payment attempts leave the wallet empty, and that sign-out revokes the session. It makes one sign-in attempt and signs out before exiting. Check that the account starts on the Free plan, paid upgrades are unavailable, and the disabled lawyer directory, Aadhaar verification, and wallet top-ups return HTTP 503. Once staging has finalized legal details and a verified email sender, test delivery, verification, and password reset with a test mailbox before inviting pilot users.

## Check transactional email before inviting users

In Render, open the service's **Environment** page and set the following on the API service.

| Variable | Value |
| --- | --- |
| `RESEND_API_KEY` | A Resend sending key for the verified domain. Store it in Render. |
| `AUTH_EMAIL_FROM` | An address on that domain, such as `Adhikaar.AI <accounts@your-domain>`. |
| `AUTH_PUBLIC_URL` | The exact HTTPS origin users open, with no path. |
| `SUPPORT_INBOX_EMAIL` | A monitored mailbox that receives the notification to review a request in the staff queue. |

If account email is unavailable, search the API startup logs for Account verification and password reset email unavailable. The warning lists setting names and reasons only. Fix the indicated values in Render, redeploy and rerun the email configuration check. A successful configuration check still requires a real delivery test with a pilot mailbox.

After the deployment, set `PILOT_SMOKE_CHECK_EMAIL_CONFIGURATION=true` when running `scripts/check-pilot-deployment.mjs` against staging. This checks that verification resend and password recovery accept requests. It submits an empty payload to each endpoint, counts toward their IP rate limits, and sends no email.

For delivery verification, use a disposable mailbox you control. Confirm that a verification link opens the staging site and works once, then request a password reset and confirm that it revokes an already signed-in session. Submit a synthetic support request and confirm the reporter receipt, the monitored inbox notification, and the record in the staff queue. Check inbox and spam folders. Keep signup closed until these checks and the legal publication checks pass.

## Public operator and contact details

After approval, record only the eight public contact values in `approvedPublicContacts` in `lib/api-zod/src/contact-email.ts` and bump both document versions. Keep private keys and inbox credentials out of this public record. A published build rejects different contact values and production signup checks them again at runtime. Set the public legal contact fields at build time for both web and native bundles. Use `VITE_LEGAL_OPERATOR_NAME`, `VITE_LEGAL_REGISTERED_ADDRESS`, `VITE_LEGAL_SUPPORT_EMAIL`, `VITE_LEGAL_SUPPORT_PHONE`, `VITE_LEGAL_GRIEVANCE_OFFICER`, `VITE_LEGAL_GRIEVANCE_EMAIL`, `VITE_LEGAL_GRIEVANCE_PHONE`, and `VITE_LEGAL_PRIVACY_EMAIL`. These values are visible in the built app. Rebuild after changing them and confirm the published pages display the intended details before enabling signup.

## Optional AI fallback

With the three `AI_FALLBACK_*` connection variables configured locally, run `node scripts/check-ai-fallback.mjs` from the app workspace before enabling fallback. It sends a synthetic prompt without the API key and expects HTTP 401 or 403, then checks that a request with the key completes a streamed answer. It does not print the provider reply or use a citizen's question. A successful check verifies the API contract. Evaluate the model on reviewed legal sources before serving pilot traffic.

Set `AI_INTEGRATIONS_OPENAI_MODEL` if the primary provider uses a model ID other than the default. To use the Adhikaar model as fallback, first serve it behind an authenticated HTTPS endpoint compatible with streaming OpenAI Chat Completions. Configure `AI_FALLBACK_BASE_URL`, `AI_FALLBACK_API_KEY`, and `AI_FALLBACK_MODEL` in the service environment. Enable `AI_FALLBACK_PRIVACY_REVIEWED=true` after reviewing that endpoint and including it in the Privacy Notice. The main production AI privacy flag also applies. When fallback is configured the primary attempt gets up to 35 seconds, with 60 seconds total across both attempts.

## Neon workspace setup

The app workspace includes a Postgres and private object-storage policy in [neon.ts](../neon.ts). From the workspace directory, link the intended Neon project and branch, then run `neon config plan` to review the policy before running `neon deploy`. Neon writes the local branch pin to `.neon` and pulls credentials into `.env.local` when there is no existing `.env`. Both files are ignored by Git.

Use the pooled `DATABASE_URL` for the Render service. For a migration, select the same database and branch in Neon, then set the migration process's `DATABASE_URL` to that branch's direct `DATABASE_URL_UNPOOLED` value. Keep the direct credential in the migration environment and enter the pooled credential in Render's Environment page. Apply the migrations before deploying and use the health endpoint to verify the deployed API can connect.

## Database migrations

The initial SQL migration and Drizzle metadata live in [`lib/db/migrations`](../lib/db/migrations). For a fresh staging database, set `DATABASE_URL` securely to the empty database, run `pnpm --filter @workspace/db migration:apply` from the repository root, then verify `/api/healthz` after deploying the matching API build. The database role used to run migrations needs permission to create the application tables and migration history.

For schema changes, run `pnpm --filter @workspace/db migration:generate --name <change-name>`. Review and commit the SQL and generated metadata together. Generation works offline. Apply reviewed migrations as a deliberate release step before promoting the matching app build. The Render start command checks migration history with `--require-current` before starting the API, so pending or mismatched migrations prevent that release from starting.

Run `pnpm --filter @workspace/db migration:status` with the intended `DATABASE_URL` to list pending migrations. `migration:apply` runs the same read-only check automatically and stops before applying SQL if it detects untracked public tables or differing migration history. Coordinate migration runs so only one operator applies them to a given database at a time. After applying, confirm the records match this checkout and check the API health endpoint for schema readiness.

The baseline creates the application tables from scratch. An existing Neon database created with schema push needs a separate adoption step. Take a recoverable backup or branch, compare the existing schema with the baseline, and reconcile differences on that branch before recording migration history. The readiness check detects missing tables and columns. A successful health check alone does not establish that indexes, constraints, backfills, or migration history match. Rotate the previously shared database credential before deployment.

Use [legal-source-review.md](./legal-source-review.md) to ingest and review source material. The admin review screen is at `/admin/legal-sources`; it requires a deliberately applied schema and a platform administrator with reviewed lawyer enrollment to activate material.

## Session index rollback compatibility

Migration `0004_session_user_lookup` adds the fifth migration record and indexes existing sessions without rewriting them. Staging has applied it. Use a revision whose startup check accepts all five migrations when rolling back code. The earlier `518039d` and `0f7c82b` revisions expect four and will reject this database at startup.

## Operator handoff before onboarding

Keep public signup closed while completing the invite-only pilot requirements. Enter provider credentials directly in the service environment.

| Work | What the operator needs to supply | How to verify |
| --- | --- | --- |
| Invite-only signup | Counsel-approved Terms and Privacy Notice, registered operator details, and monitored support, privacy, and grievance contacts. | Publish both documents and their version identifiers, rebuild the app, and verify the rendered contact details. Exercise one invitation through email verification and password reset. |
| Transactional email and support | A verified Resend sending domain and key, the staging HTTPS origin, and a monitored support inbox. | Run the email configuration probe above. Verify actual delivery to a controlled mailbox and a synthetic ticket in the support queue. |
| Private photos and deletion | Private Neon or R2 bucket and server-only storage credentials. | Run the [storage check](./object-storage.md), then upload, replace, and remove a synthetic lawyer photo and verify account deletion removes the remaining uploads. |
| Legal chat | A qualified reviewer with eligible staff access, review of the four staged drafts, and a provider whose data handling has been reviewed. | Run the [legal-source review](./legal-source-review.md) and compare live synthetic answers with the reviewed passages. |
| Verification and lawyer discovery | An approved Aadhaar integration route and staffing for documented lawyer enrollment review. | Use [identity verification](./identity-verification.md) and the [directory release gate](./lawyer-directory-review.md) before enabling the corresponding public flows. |
| Subscriptions | Both roles use Free ₹0, Pro ₹499, Max ₹799 and Ultra ₹999 monthly. Verify six role-specific paid plans in Razorpay test mode. Native billing requires store configuration. | Verify the [payment checklist](./payment-launch.md) through activation, cancellation, replay, and refund cases before enabling checkout. |
| Mobile release | A physical Android device, a signed iPhone device build, and access to the store accounts. | Run the [device and submission checks](./mobile-release.md), including session persistence after a force-quit. |

## What the free pilot tier means

Render's current free web services spin down after 15 minutes without traffic, take about a minute to wake, and share a 750-hour monthly allowance per workspace. Their local filesystem is ephemeral. Adhikaar.AI keeps its durable database in Neon and object files in the configured private storage bucket, but the cold start still makes this suitable for a demo or a small, non-urgent pilot—not a reliable public launch or urgent legal service. Review [Render's current free-plan limits](https://render.com/docs/free) before onboarding users, and move to an always-on paid service before relying on the app for time-sensitive legal matters.

This Blueprint does not make unfinished product features live. Aadhaar verification, automated lawyer credential verification, payments, verified legal-source coverage, published operator/contact details, and counsel-reviewed privacy/terms still need completion before a public launch. The public lawyer directory and new connection requests are disabled in production until counsel completes the review described in [lawyer-directory-review.md](./lawyer-directory-review.md); set `LAWYER_DIRECTORY_ENABLED=true` only after that review and the required moderation workflow are ready. Review [identity-verification.md](./identity-verification.md) before selecting an Aadhaar flow; the current citizen verification endpoint is intentionally unavailable and does not collect Aadhaar data. Follow the [sandbox checkout instructions](./payment-launch.md) for web testing. Keep live checkout disabled pending provider verification and separate native billing setup.

Pilot invitation check: each normalized email and each code hash must appear once. A malformed entry, duplicate or trailing comma closes invite-only signup for everyone until corrected. Keep public signup disabled while correcting the list.

Before inviting testers, run `PILOT_SMOKE_REQUIRE_INVITES=true node scripts/check-pilot-deployment.mjs https://your-staging-host FULL_COMMIT_SHA` from main. This requires invitation-only onboarding, rejection of an uninvited signup, and both email configuration probes. A closed staging site can pass the default smoke test but fails this check. Verify delivery separately with an authorized test inbox.
