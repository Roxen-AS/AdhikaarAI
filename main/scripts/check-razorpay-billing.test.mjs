import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { readRazorpayPlans, matchesRazorpayPlan, verifyRazorpayCheckout, verifyRazorpayWebhook } from "../artifacts/api-server/src/lib/razorpay-billing.ts";

const config = Object.fromEntries(["CITIZEN_PRO", "CITIZEN_MAX", "LAWYER_PRO", "LAWYER_MAX"].flatMap((tier, i) => [
  ["RAZORPAY_" + tier + "_PLAN_ID", "plan_Fixture" + i],
  ["RAZORPAY_" + tier + "_AMOUNT_PAISE", String(10000 * (i + 1))],
]));

test("four distinct monthly INR plan definitions are required", () => {
  const plans = readRazorpayPlans(config);
  assert.deepEqual(plans.map(({ role, tier }) => role + "/" + tier), ["citizen/pro", "citizen/max", "lawyer/pro", "lawyer/max"]);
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
