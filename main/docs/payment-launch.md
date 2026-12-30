# Payments launch plan

## Current state

- Razorpay is the selected gateway for web checkout.
- In the local web development preview, the wallet retains the operator-provided [manual Razorpay link](https://razorpay.me/@akashks12). Production web and native builds show that payments are unavailable. The preview does not reconcile payments or activate paid features.
- Approved monthly INR prices for both roles: Free 0, Pro 499, Max 799, Ultra 999. Verify the deployed test configuration against the merchant dashboard. Each CITIZEN and LAWYER tier (PRO, MAX, ULTRA) needs its own `RAZORPAY_<ROLE>_<TIER>_PLAN_ID` and matching `RAZORPAY_<ROLE>_<TIER>_AMOUNT_PAISE` (49900, 79900, 99900 respectively). Free requires no provider plan.
- `POST /api/wallet/topup`, `/withdraw`, and `/pay-consultation` are intentionally unavailable. Plan upgrades must remain disabled until a verified checkout and webhook flow is shipped.
- Lawyer plan tier does not affect directory ranking. Paid placement is not sold.

The server-side plan mapping, signature validators, and test-only paid billing period verification are implemented and covered by release tests. A migration adds durable account-to-subscription bindings with the agreed role, tier, price and test/live mode. Test subscriptions cannot activate paid access. Accounts with billing records require support review before deletion. The sandbox reconciliation worker periodically reads provider records, stores verified period evidence and retries provider failures using a fenced database lease. Refunded or expired periods are cleared on a successful refresh. Staff-only web sandbox checkout is implemented, including a durable reservation before the provider POST and one attempt per account. It remains disabled by default. Live paid entitlement activation and merchant sandbox verification are outstanding. No live checkout is enabled.

A disabled-by-default raw-body endpoint at `/api/billing/razorpay/webhook` accepts signed subscription events and stores only event type and subscription/payment identifiers in a durable deduplicated queue. Keep `RAZORPAY_WEBHOOK_ENABLED=false` and `RAZORPAY_RECONCILIATION_ENABLED=false` until the merchant test environment is configured. Configure a separate `RAZORPAY_WEBHOOK_SECRET` for the test merchant. Browser session and origin exemptions apply only to the signed callback endpoint.

To run a staff sandbox checkout, configure all six paid test plans at the approved prices, test API credentials, a separate webhook secret and the webhook endpoint. Enable `RAZORPAY_WEBHOOK_ENABLED`, `RAZORPAY_RECONCILIATION_ENABLED`, and `RAZORPAY_SANDBOX_CHECKOUT_ENABLED` only for testing. The staff-only Plans page displays the test prices and provides a Razorpay-hosted payment link. A sandbox subscription has 12 months of test billing cycles. If an attempt returns an ambiguous response, find the matching `adhikaar_attempt` note in the provider dashboard before permitting another attempt. This avoids duplicate subscriptions. No sandbox payment grants paid access. Staff can refresh the recorded payment status and cancel a test subscription using the Plans screen. After the provider confirms a terminal state, the binding is retained for the audit trail and the account can initiate another test subscription.

### Resume an unpaid test checkout

After opening the payment link or leaving the Plans tab, select the same test tier again to resume. The server reads the bound subscription from Razorpay Test Mode before returning the saved link. A provider outage blocks resumption and preserves the reservation. Authorization or payment closes the local link even while webhook processing is delayed. If the operator sees a mismatch, check the provider dashboard before cancelling. The app cannot invalidate a link already copied outside the app.

### Recover a lost test checkout response

When a staff checkout shows **Checkout requires staff review**, use the original staff account on the web. In the merchant dashboard, select Test Mode and locate the subscription with the exact `adhikaar_attempt` reference shown in Plans. Enter only the matching `sub_` ID and select **Verify and link test subscription**. The server reads the test record, checks the reservation, plan, amount mapping, quantity and cycle count, then links it for reconciliation. Recovery never sends another create request, restores a payment link or enables paid access. Refresh status after reconciliation and use **Cancel test subscription** to close the test if required.

If there is no matching record or several plausible records, keep the reservation in place and ask the merchant operator to investigate. Never paste API keys or a hosted payment URL into the recovery form. A locally expired link does not prove the subscription was cancelled.

## Web subscriptions

Create six monthly INR plans in Razorpay Subscriptions: citizen Pro/Max/Ultra and lawyer Pro/Max/Ultra. Razorpay plan IDs and their amount/currency must be mapped server-side to Adhikaar.AI's fixed entitlements; the client must never choose an amount or entitlement.

Implementation and production checks must include:

1. Create a subscription from the server using the configured plan ID and an authenticated account. Never expose the API secret to the browser or mobile bundle.
2. Save the local user, role, tier, provider subscription ID, provider status, and billing period before granting paid entitlements.
3. Verify Checkout signatures server-side against the provider subscription ID saved by the server, not an ID supplied by the browser.
4. Receive Razorpay webhooks on a raw-body route and validate `X-Razorpay-Signature` using a distinct webhook secret. Deduplicate events and make state updates safe under duplicate and out-of-order deliveries; fetch current provider state before changing entitlements where needed.
5. Grant/renew a plan only on provider-confirmed active/paid state. Cancellation must stop future renewal and retain access only through the paid period. Provide status, cancellation, failed-payment, refund, and support paths.
6. Test with Razorpay test-mode credentials and webhooks before enabling live keys. Keep live checkout off until the app's prices, renewal disclosure, cancellation policy, refund/support details, and tax treatment are approved.

Razorpay requires a plan before creating a subscription. Plans are recurring templates with a period and amount, so create and verify the six plans in the Dashboard at the approved prices. See [Razorpay Create Plan API](https://razorpay.com/docs/api/payments/subscriptions/create-plan/?preferred-country=IN).

Before wiring checkout, run `node scripts/check-razorpay-plans.mjs` from the app workspace with `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` set locally to test-mode credentials. For each of `CITIZEN_PRO`, `CITIZEN_MAX`, `CITIZEN_ULTRA`, `LAWYER_PRO`, `LAWYER_MAX`, and `LAWYER_ULTRA`, set `RAZORPAY_<TIER>_PLAN_ID`. Prices are fixed server-side at 49900, 79900 and 99900 paise respectively; an optional `RAZORPAY_<TIER>_AMOUNT_PAISE` must match. The check fetches plan metadata and verifies the ID, INR amount, and monthly interval. It makes read-only requests. [Razorpay plan lookup](https://github.com/razorpay/markdown-docs/blob/master/api/payments/subscriptions-custom.md#fetch-a-plan-by-id)

After creating a test subscription and completing its test payment, run `node scripts/check-razorpay-subscription.mjs citizen pro sub_...` with the same test credentials and approved plan mapping. This read-only check verifies the latest matching paid invoice, exact INR amount, captured payment, zero refund and current monthly billing dates. It checks the provider directly without updating user access. See [Razorpay subscription invoice API](https://github.com/razorpay/razorpay-node/blob/master/documents/subscription.md#fetch-all-invoices-for-a-subscription).

## Mobile store billing

Do not embed Razorpay web checkout as the purchase route for digital plan entitlements in the iOS or Google Play app.

- Apple generally requires In-App Purchase for subscriptions that unlock in-app features. Its external-purchase entitlements are limited by storefront and eligibility; get App Review guidance before relying on one. Use StoreKit for iOS unless an approved exception/entitlement applies. See [Apple App Review Guidelines, section 3.1](https://developer.apple.com/app-store/review/guidelines/#payments).
- Google Play generally requires Play Billing for digital subscriptions. Developers serving India can opt into an alternative billing program alongside Play Billing, subject to enrollment, user experience, reporting, PCI DSS and fraud-reporting requirements. For the initial Android release, use Play Billing unless Adhikaar.AI enrolls and implements the India alternative-billing program. See [Google Play India alternative billing](https://support.google.com/googleplay/android-developer/answer/13306652?hl=en) and [Google Play payments policy](https://support.google.com/googleplay/android-developer/answer/10281818?hl=en).
- All billing paths must update one server-owned entitlement record so a user receives the same active plan across web, Android, and iOS. Validate store receipts/server notifications before granting mobile entitlements; do not trust a client-side success callback.

Real-time, one-to-one lawyer consultations are a separate payment product and may have different store rules. Keep them out of the subscription checkout until the exact consultation flow has been reviewed against each store's current policy.

## Required before implementation can be enabled

- [x] Monthly INR prices for citizen Pro, Max and Ultra.
- [x] Monthly INR prices for lawyer Pro, Max and Ultra.
- [ ] Razorpay merchant account approved for recurring subscriptions and test-mode API keys.
- [ ] Six Razorpay monthly plan IDs, with amounts and INR currency verified against the approved prices.
- [ ] Webhook URL and a new, dedicated webhook secret; subscribe to the required subscription lifecycle events.
- [ ] Store billing decision: StoreKit/Google Play Billing for native subscriptions, or documented/enrolled alternative programs where eligible.
- [ ] Approved renewal, cancellation, refund, tax, and customer-support wording.
