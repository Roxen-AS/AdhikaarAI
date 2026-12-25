import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { readRazorpayPlans, matchesRazorpayPlan, verifyRazorpayCheckout, verifyRazorpayWebhook, verifiedRazorpayPaidPeriod, fetchRazorpayPaidPeriod } from "../artifacts/api-server/src/lib/razorpay-billing.ts";

const config = Object.fromEntries(["CITIZEN_PRO", "CITIZEN_MAX", "CITIZEN_ULTRA", "LAWYER_PRO", "LAWYER_MAX", "LAWYER_ULTRA"].flatMap((tier, i) => [
  ["RAZORPAY_" + tier + "_PLAN_ID", "plan_Fixture" + i],
  ["RAZORPAY_" + tier + "_AMOUNT_PAISE", String([49900, 79900, 99900][i % 3])],
]));

test("six distinct monthly INR plan definitions are required", () => {
  const plans = readRazorpayPlans(config);
  assert.deepEqual(plans.map(({ role, tier }) => role + "/" + tier), ["citizen/pro", "citizen/max", "citizen/ultra", "lawyer/pro", "lawyer/max", "lawyer/ultra"]);
  assert.deepEqual(plans.map(plan => plan.amountPaise), [49900, 79900, 99900, 49900, 79900, 99900]);
  assert.throws(() => readRazorpayPlans({}));
  assert.throws(() => readRazorpayPlans({ ...config, RAZORPAY_CITIZEN_PRO_AMOUNT_PAISE: "0" }));
  assert.throws(() => readRazorpayPlans({ ...config, RAZORPAY_CITIZEN_PRO_AMOUNT_PAISE: "1.2" }));
  assert.throws(() => readRazorpayPlans({ ...config, RAZORPAY_CITIZEN_PRO_PLAN_ID: config.RAZORPAY_LAWYER_PRO_PLAN_ID }));
});

test("the provider plan must match the configured amount, interval, currency and ID", () => {
  const plan = readRazorpayPlans(config)[0];
  const remote = { id: plan.id, entity: "plan", period: "monthly", interval: 1, item: { currency: "INR", amount: plan.amountPaise } };
  assert.equal(matchesRazorpayPlan(plan, remote), true);
  assert.equal(matchesRazorpayPlan(plan, { ...remote, interval: 2 }), false);
  assert.equal(matchesRazorpayPlan(plan, { ...remote, id: "plan_Other" }), false);
  assert.equal(matchesRazorpayPlan(plan, { ...remote, item: { ...remote.item, currency: "USD" } }), false);
  assert.equal(matchesRazorpayPlan(plan, { ...remote, item: { ...remote.item, amount: plan.amountPaise + 1 } }), false);
  assert.equal(matchesRazorpayPlan(plan, null), false);
});

const sign = (secret, body) => createHmac("sha256", secret).update(body).digest("hex");

test("webhook signatures authenticate exact bytes and a dedicated secret", () => {
  const body = Buffer.from('{"event":"subscription.charged", "payload":{}}');
  const signature = sign("webhook-fixture", body);
  assert.equal(verifyRazorpayWebhook("webhook-fixture", body, signature), true);
  assert.equal(verifyRazorpayWebhook("merchant-fixture", body, signature), false);
  assert.equal(verifyRazorpayWebhook("webhook-fixture", Buffer.from(JSON.stringify(JSON.parse(body.toString()))), signature), false);
  assert.equal(verifyRazorpayWebhook("webhook-fixture", body, "xyz"), false);
  assert.equal(verifyRazorpayWebhook("", body, signature), false);
});

test("checkout signatures are tied to the server's subscription", () => {
  const signature = sign("merchant-fixture", "pay_Fixture|sub_Original");
  assert.equal(verifyRazorpayCheckout("merchant-fixture", "pay_Fixture", "sub_Original", signature), true);
  assert.equal(verifyRazorpayCheckout("merchant-fixture", "pay_Fixture", "sub_Different", signature), false);
  assert.equal(verifyRazorpayCheckout("merchant-fixture", "pay_Other", "sub_Original", signature), false);
  assert.equal(verifyRazorpayCheckout("merchant-fixture", "invalid", "sub_Original", signature), false);
});

const plan = readRazorpayPlans(config)[0];
const periodStart = Date.parse("2026-12-01T00:00:00Z") / 1000;
const periodEnd = Date.parse("2027-01-01T00:00:00Z") / 1000;
const now = new Date("2026-12-22T12:00:00Z");
const subscription = { id: "sub_Fixture", entity: "subscription", plan_id: plan.id, quantity: 1, paid_count: 1, status: "active" };
const invoice = { id: "inv_Fixture", entity: "invoice", subscription_id: subscription.id, status: "paid", payment_id: "pay_Fixture", currency: "INR", amount: plan.amountPaise, amount_paid: plan.amountPaise, amount_due: 0, paid_at: periodStart, billing_start: periodStart, billing_end: periodEnd, line_items: [{ type: "plan", quantity: 1, amount: plan.amountPaise, currency: "INR" }] };
const payment = { id: invoice.payment_id, entity: "payment", invoice_id: invoice.id, status: "captured", captured: true, currency: "INR", amount: plan.amountPaise, refund_status: null, amount_refunded: 0 };
const verify = (sub = subscription, inv = invoice, pay = payment, asOf = now) => verifiedRazorpayPaidPeriod(plan, subscription.id, sub, inv, pay, asOf);

test("only a fully paid captured monthly billing period is valid; cancellation preserves that period", () => {
  assert.equal(verify().endsAt.toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(verify({ ...subscription, status: "cancelled" }).endsAt.toISOString(), "2027-01-01T00:00:00.000Z");
  for (const changed of [{ paid_count: 0 }, { plan_id: "plan_Other" }, { id: "sub_Other" }, { quantity: 2 }, { status: "authenticated" }]) assert.equal(verify({ ...subscription, ...changed }), null);
  for (const changed of [{ subscription_id: "sub_Other" }, { status: "issued" }, { amount_paid: 1 }, { amount_due: 1 }, { currency: "USD" }, { billing_end: periodEnd + 31 * 86400 }, { paid_at: periodEnd }, { line_items: [] }]) assert.equal(verify(subscription, { ...invoice, ...changed }), null);
  for (const changed of [{ invoice_id: "inv_Other" }, { status: "authorized" }, { captured: false }, { amount: 1 }, { currency: "USD" }, { amount_refunded: 1, refund_status: "partial" }, { refund_status: "full" }]) assert.equal(verify(subscription, invoice, { ...payment, ...changed }), null);
  assert.equal(verify(subscription, invoice, payment, new Date("2027-01-01T00:00:00Z")), null);
  assert.equal(verify(subscription, invoice, payment, new Date("2026-11-30T00:00:00Z")), null);
});

test("read-only test-mode lookups obtain evidence from provider records, not webhook claims", async () => {
  const requests = [];
  const testEnv = { RAZORPAY_KEY_ID: "rzp_test_Fixture", RAZORPAY_KEY_SECRET: "fixture" };
  let providerPayment = payment;
  const request = async (url, options) => {
    const path = new URL(url).pathname;
    requests.push(path);
    assert.equal(new URL(url).origin, "https://api.razorpay.com");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Basic " + Buffer.from("rzp_test_Fixture:fixture").toString("base64"));
    if (path === "/v1/plans/" + plan.id) return Response.json({ entity: "plan", id: plan.id, period: "monthly", interval: 1, item: { currency: "INR", amount: plan.amountPaise } });
    if (path === "/v1/subscriptions/" + subscription.id) return Response.json(subscription);
    if (path === "/v1/invoices") {
      assert.equal(new URL(url).searchParams.get("subscription_id"), subscription.id);
      return Response.json({ entity: "collection", items: [{ ...invoice, status: "issued" }, invoice] });
    }
    if (path === "/v1/payments/" + payment.id) return Response.json(providerPayment);
    throw new Error("Unexpected lookup");
  };
  assert.equal((await fetchRazorpayPaidPeriod(plan, subscription.id, testEnv, request, now)).paymentId, payment.id);
  assert.equal(requests.length, 4);
  providerPayment = { ...payment, refund_status: "partial", amount_refunded: 100 };
  assert.equal(await fetchRazorpayPaidPeriod(plan, subscription.id, testEnv, request, now), null);
  await assert.rejects(fetchRazorpayPaidPeriod(plan, subscription.id, { ...testEnv, RAZORPAY_KEY_ID: "rzp_live_Fixture" }, request, now), /test credentials/);
  assert.equal(requests.length, 8);
});
