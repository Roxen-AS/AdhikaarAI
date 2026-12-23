import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { reconcileNextRazorpaySubscription } from "../artifacts/api-server/src/lib/razorpay-reconciliation.ts";
import { pool } from "../lib/db/src/index.ts";

const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/adhikaar_ci");
const env = { RAZORPAY_RECONCILIATION_ENABLED: "true", RAZORPAY_KEY_ID: "rzp_test_Fixture", RAZORPAY_KEY_SECRET: "fixture-only" };
const suffix = randomUUID().replaceAll("-", "");
const subscriptionId = "sub_" + suffix;
const invoiceId = "inv_" + suffix;
const paymentId = "pay_" + suffix;
const planId = "plan_" + suffix;
const eventId = "event_" + suffix;
const amount = 10000;
const start = Math.floor(Date.now() / 1000) - 86400;
const end = start + 30 * 86400;
let calls = 0;
let refunded = false;
let unavailable = false;
const request = async target => {
  calls++;
  if (unavailable) return new Response(null, { status: 503 });
  const path = new URL(target).pathname;
  if (path === "/v1/plans/" + planId) return Response.json({ id: planId, entity: "plan", period: "monthly", interval: 1, item: { currency: "INR", amount } });
  if (path === "/v1/subscriptions/" + subscriptionId) return Response.json({ id: subscriptionId, entity: "subscription", plan_id: planId, status: "active", paid_count: 1, quantity: 1 });
  if (path === "/v1/invoices") return Response.json({ entity: "collection", items: [{ id: invoiceId, entity: "invoice", subscription_id: subscriptionId, payment_id: paymentId, status: "paid", amount, amount_paid: amount, amount_due: 0, currency: "INR", paid_at: start, billing_start: start, billing_end: end, line_items: [{ type: "plan", amount, currency: "INR", quantity: 1 }] }] });
  if (path === "/v1/payments/" + paymentId) return Response.json({ id: paymentId, entity: "payment", invoice_id: invoiceId, status: "captured", captured: true, currency: "INR", amount, amount_refunded: refunded ? amount : 0, refund_status: refunded ? "full" : null });
  throw new Error("Unexpected fixture request");
};
let userId;
try {
  const { rows: [user] } = await pool.query("insert into users(email,name,role,password_hash) values ($1,'Billing fixture','citizen','fixture') returning id", [suffix + "@example.test"]);
  userId = user.id;
  // Use a past due time so this fixture is selected before any previous CI rows.
  await pool.query("insert into razorpay_subscriptions(subscription_id,user_id,mode,role,tier,plan_id,amount_paise,reconcile_after) values ($1,$2,'test','citizen','pro',$3,$4,'2000-01-01')", [subscriptionId,userId,planId,amount]);
  await pool.query("insert into razorpay_webhook_events(event_id,event_type,subscription_id) values ($1,'subscription.charged',$2)", [eventId,subscriptionId]);
  const status = async () => (await pool.query("select s.*,u.subscription_plan,u.subscription_status from razorpay_subscriptions s join users u on s.user_id=u.id where s.subscription_id=$1", [subscriptionId])).rows[0];
  const due = () => pool.query("update razorpay_subscriptions set reconcile_after='2000-01-01' where subscription_id=$1", [subscriptionId]);
  assert.equal(await reconcileNextRazorpaySubscription({ ...env, RAZORPAY_KEY_ID: "rzp_live_Fixture" }, request), false);
  assert.equal(calls, 0);
  let releaseLookup;
  let lookupStarted;
  const started = new Promise(resolve => { lookupStarted = resolve; });
  const release = new Promise(resolve => { releaseLookup = resolve; });
  const first = reconcileNextRazorpaySubscription(env, async (target, options) => {
    if (new URL(target).pathname === "/v1/plans/" + planId) {
      lookupStarted();
      await release;
    }
    return request(target, options);
  });
  await started;
  try {
    assert.equal(await reconcileNextRazorpaySubscription(env, request), false);
  } finally {
    releaseLookup();
  }
  assert.equal(await first, true);
  let row = await status();
  assert.equal(row.verified_payment_id, paymentId);
  assert.equal(row.verified_invoice_id, invoiceId);
  assert.equal(row.verified_period_end.getTime(), end * 1000);
  assert.equal(row.subscription_plan, "free");
  assert.equal(row.reconcile_token, null);
  assert.ok(row.reconcile_after > new Date());
  assert.ok((await pool.query("select processed_at from razorpay_webhook_events where event_id=$1", [eventId])).rows[0].processed_at);
  await due();
  unavailable = true;
  assert.equal(await reconcileNextRazorpaySubscription(env, request), true);
  row = await status();
  assert.equal(row.verified_payment_id, paymentId);
  assert.ok(row.reconcile_after > new Date());
  await due();
  unavailable = false;
  refunded = true;
  assert.equal(await reconcileNextRazorpaySubscription(env, request), true);
  row = await status();
  assert.equal(row.verified_payment_id, null);
  assert.equal(row.verified_period_end, null);
  assert.equal(row.subscription_plan, "free");
  console.log("Razorpay sandbox reconciliation passed: durable evidence, retry on provider failure, refund invalidation, and no live entitlement changes.");
} finally {
  await pool.query("delete from razorpay_webhook_events where subscription_id=$1", [subscriptionId]);
  await pool.query("delete from razorpay_subscriptions where subscription_id=$1", [subscriptionId]);
  if (userId) await pool.query("delete from users where id=$1", [userId]);
  await pool.end();
}
