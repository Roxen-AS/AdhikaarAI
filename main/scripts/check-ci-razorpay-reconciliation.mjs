import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { recoverSandboxCheckout, cancelSandboxCheckout, createSandboxCheckout, sandboxCheckoutStatus } from "../artifacts/api-server/src/lib/razorpay-checkout.ts";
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
const amount = 49900;
const start = Math.floor(Date.now() / 1000) - 86400;
const end = start + 30 * 86400;
let calls = 0;
let refunded = false;
let unavailable = false;
const providerFixture = (subscriptionId, planId) => async target => {
  calls++;
  if (unavailable) return new Response(null, { status: 503 });
  const path = new URL(target).pathname;
  if (path === "/v1/plans/" + planId) return Response.json({ id: planId, entity: "plan", period: "monthly", interval: 1, item: { currency: "INR", amount } });
  if (path === "/v1/subscriptions/" + subscriptionId) return Response.json({ id: subscriptionId, entity: "subscription", plan_id: planId, status: "active", paid_count: 1, quantity: 1 });
  if (path === "/v1/invoices") return Response.json({ entity: "collection", items: [{ id: invoiceId, entity: "invoice", subscription_id: subscriptionId, payment_id: paymentId, status: "paid", amount, amount_paid: amount, amount_due: 0, currency: "INR", paid_at: start, billing_start: start, billing_end: end, line_items: [{ type: "plan", amount, currency: "INR", quantity: 1 }] }] });
  if (path === "/v1/payments/" + paymentId) return Response.json({ id: paymentId, entity: "payment", invoice_id: invoiceId, status: "captured", captured: true, currency: "INR", amount, amount_refunded: refunded ? amount : 0, refund_status: refunded ? "full" : null });
  throw new Error("Unexpected fixture request");
};
const request = providerFixture(subscriptionId, planId);
let userId;
let checkoutUserId;
let failedUserId;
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
  const { rows: [checkoutUser] } = await pool.query("insert into users(email,name,role,password_hash,is_platform_admin) values ($1,'Checkout fixture','citizen','fixture',true) returning id", [suffix + "@checkout.example.test"]);
  checkoutUserId = checkoutUser.id;
  const checkoutEnv = { ...env, RAZORPAY_SANDBOX_CHECKOUT_ENABLED: "true", RAZORPAY_WEBHOOK_ENABLED: "true", RAZORPAY_WEBHOOK_SECRET: "fixture-signature" };
  for (const [i, tier] of ["CITIZEN_PRO", "CITIZEN_MAX", "CITIZEN_ULTRA", "LAWYER_PRO", "LAWYER_MAX", "LAWYER_ULTRA"].entries()) {
    checkoutEnv["RAZORPAY_" + tier + "_PLAN_ID"] = "plan_checkout" + i;
    checkoutEnv["RAZORPAY_" + tier + "_AMOUNT_PAISE"] = String([49900, 79900, 99900][i % 3]);
  }
  let posts = 0;
  let releasePost;
  let postStarted;
  const startedPost = new Promise(resolve => { postStarted = resolve; });
  const releasedPost = new Promise(resolve => { releasePost = resolve; });
  let providerRecord;
  const checkoutFetch = async (target, options) => {
    if (options.method === "GET") {
      assert.equal(target, "https://api.razorpay.com/v1/subscriptions/sub_checkout" + suffix);
      assert.equal(options.redirect, "error");
      return Response.json(providerRecord);
    }
    if (options.method !== "POST") return Response.json({ id: "plan_checkout0", entity: "plan", period: "monthly", interval: 1, item: { currency: "INR", amount } });
    posts++;
    const body = JSON.parse(options.body);
    assert.equal(body.plan_id, "plan_checkout0");
    assert.equal(body.customer_notify, false);
    assert.equal(body.quantity, 1);
    assert.equal(body.total_count, 12);
    postStarted();
    await releasedPost;
    providerRecord = { id: "sub_checkout" + suffix, entity: "subscription", plan_id: body.plan_id, status: "created", quantity: 1, total_count: 12, notes: body.notes, short_url: "https://rzp.io/rzp/fixture", paid_count: 0 };
    return Response.json(providerRecord);
  };
  assert.equal((await createSandboxCheckout(userId, "pro", amount, checkoutEnv, checkoutFetch)).status, "forbidden");
  assert.equal((await createSandboxCheckout(checkoutUserId, "pro", amount, { ...checkoutEnv, RAZORPAY_KEY_ID: "rzp_live_fixture" }, checkoutFetch)).status, "unavailable");
  assert.equal((await createSandboxCheckout(checkoutUserId, "pro", amount + 1, checkoutEnv, checkoutFetch)).status, "price_changed");
  const checkout = createSandboxCheckout(checkoutUserId, "pro", amount, checkoutEnv, checkoutFetch);
  await startedPost;
  try {
    assert.equal((await createSandboxCheckout(checkoutUserId, "pro", amount, checkoutEnv, checkoutFetch)).status, "review_required");
  } finally { releasePost(); }
  const result = await checkout;
  assert.equal(result.status, "ready");
  assert.equal((await createSandboxCheckout(checkoutUserId, "pro", amount, checkoutEnv, checkoutFetch)).subscriptionId, result.subscriptionId);
  assert.equal(posts, 1);
  const { rows: [bound] } = await pool.query("select s.user_id,s.mode,u.subscription_plan from razorpay_subscriptions s join users u on s.user_id=u.id where s.subscription_id=$1", [result.subscriptionId]);
  assert.deepEqual(bound, { user_id: checkoutUserId, mode: "test", subscription_plan: "free" });
  const action = await sandboxCheckoutStatus(checkoutUserId);
  assert.equal(action.subscriptionId, result.subscriptionId);
  assert.equal(action.linkAvailable, true);
  assert.ok(!("checkoutUrl" in action));
  assert.equal(action.expiresAt.getTime(), result.expiresAt.getTime());
  const retryCheckout = () => createSandboxCheckout(checkoutUserId, "pro", amount, checkoutEnv, checkoutFetch);
  await pool.query("update razorpay_checkout_attempts set expires_at=now()-interval '1 second' where user_id=$1", [checkoutUserId]);
  assert.equal((await sandboxCheckoutStatus(checkoutUserId)).linkAvailable, false);
  assert.equal((await retryCheckout()).status, "review_required");
  await pool.query("update razorpay_checkout_attempts set expires_at=$1 where user_id=$2", [result.expiresAt, checkoutUserId]);
  const resumeWith = handler => createSandboxCheckout(checkoutUserId, "pro", amount, checkoutEnv,
    (target, options) => options.method === "GET" ? handler() : checkoutFetch(target, options));
  assert.equal((await resumeWith(() => new Response(null, { status: 503 }))).status, "unavailable");
  assert.equal((await resumeWith(() => Response.json({ ...providerRecord, id: "sub_unrelated" }))).status, "review_required");
  assert.equal((await resumeWith(async () => {
    await pool.query("update razorpay_checkout_attempts set expires_at=now()-interval '1 second' where user_id=$1", [checkoutUserId]);
    return Response.json(providerRecord);
  })).status, "review_required");
  await pool.query("update razorpay_checkout_attempts set expires_at=$1 where user_id=$2", [result.expiresAt, checkoutUserId]);
  assert.equal((await retryCheckout()).status, "ready");
  assert.equal((await resumeWith(() => Response.json({ ...providerRecord, status: "authenticated" }))).status, "review_required");
  assert.equal((await sandboxCheckoutStatus(checkoutUserId)).linkAvailable, false);
  assert.equal((await retryCheckout()).status, "review_required");
  assert.equal(posts, 1);
  console.log("Checkout resume passed: unavailable provider, mismatched binding, expiry during lookup and authorization before webhook.");
  const reconcileCheckout = async () => {
    await pool.query("update razorpay_subscriptions set reconcile_after='1999-01-01' where subscription_id=$1", [result.subscriptionId]);
    const provider = providerFixture(result.subscriptionId, "plan_checkout0");
    assert.equal(await reconcileNextRazorpaySubscription(checkoutEnv, provider), true);
  };
  refunded = false;
  await reconcileCheckout();
  assert.ok((await sandboxCheckoutStatus(checkoutUserId)).verifiedPeriodEnd);
  assert.equal((await sandboxCheckoutStatus(checkoutUserId)).linkAvailable, false);
  assert.equal((await retryCheckout()).status, "review_required");
  refunded = true;
  await reconcileCheckout();
  assert.equal((await sandboxCheckoutStatus(checkoutUserId)).verifiedPeriodEnd, null);
  assert.equal((await sandboxCheckoutStatus(checkoutUserId)).linkAvailable, false);
  assert.equal((await retryCheckout()).status, "review_required");
  assert.equal(posts, 1);
  console.log("Expired, verified and refunded checkouts never reissue a test link or duplicate a provider POST.");
  let cancelPosts = 0;
  let providerStatus = "created";
  const cancelFetch = async (target, options) => {
    const path = new URL(target).pathname;
    if (path.endsWith("/cancel")) {
      cancelPosts++;
      assert.equal(JSON.parse(options.body).cancel_at_cycle_end, false);
      providerStatus = "cancelled";
      // Simulate a lost response after Razorpay cancelled the subscription.
      throw new Error("Synthetic cancellation response lost");
    }
    assert.equal(path, "/v1/subscriptions/" + result.subscriptionId);
    return Response.json({ id: result.subscriptionId, entity: "subscription", plan_id: "plan_checkout0", status: providerStatus });
  };
  assert.equal(await cancelSandboxCheckout(userId, result.subscriptionId, checkoutEnv, cancelFetch), "forbidden");
  assert.equal(await cancelSandboxCheckout(checkoutUserId, result.subscriptionId, { ...checkoutEnv, RAZORPAY_KEY_ID: "rzp_live_fixture" }, cancelFetch), "unavailable");
  for (const mismatch of [{ id: "sub_other" }, { plan_id: "plan_other" }, { entity: "payment" }]) {
    const mismatchedProvider = async (target, options) => {
      assert.equal(new URL(target).pathname, "/v1/subscriptions/" + result.subscriptionId);
      assert.notEqual(options.method, "POST");
      return Response.json({
        id: result.subscriptionId, entity: "subscription", plan_id: "plan_checkout0",
        status: "cancelled", ...mismatch,
      });
    };
    assert.equal(await cancelSandboxCheckout(checkoutUserId, result.subscriptionId, checkoutEnv, mismatchedProvider), "review_required");
    assert.equal((await sandboxCheckoutStatus(checkoutUserId)).subscriptionId, result.subscriptionId);
    const { rows: [pending] } = await pool.query("select cancelled_at from razorpay_subscriptions where subscription_id=$1", [result.subscriptionId]);
    assert.equal(pending.cancelled_at, null);
  }
  await assert.rejects(cancelSandboxCheckout(checkoutUserId, result.subscriptionId, checkoutEnv, cancelFetch), /response lost/);
  assert.ok(await sandboxCheckoutStatus(checkoutUserId));
  assert.equal(await cancelSandboxCheckout(checkoutUserId, result.subscriptionId, checkoutEnv, cancelFetch), "cancelled");
  assert.equal(await sandboxCheckoutStatus(checkoutUserId), null);
  assert.equal(await cancelSandboxCheckout(checkoutUserId, result.subscriptionId, checkoutEnv, cancelFetch), "cancelled");
  assert.equal(cancelPosts, 1);
  const { rows: [closed] } = await pool.query("select cancelled_at from razorpay_subscriptions where subscription_id=$1", [result.subscriptionId]);
  assert.ok(closed.cancelled_at);
  const newCheckout = await createSandboxCheckout(checkoutUserId, "pro", amount, checkoutEnv, async (target, options) => {
    if (options.method !== "POST") return checkoutFetch(target, options);
    const body = JSON.parse(options.body);
    return Response.json({ id: "sub_next" + suffix, entity: "subscription", plan_id: body.plan_id, status: "created", quantity: 1, total_count: 12, notes: body.notes, paid_count: 0, short_url: "https://rzp.io/rzp/fixture2" });
  });
  assert.equal(newCheckout.status, "ready");
  const nextId = newCheckout.subscriptionId;
  const nextAttempt = await sandboxCheckoutStatus(checkoutUserId);
  const paidBeforeWebhook = await createSandboxCheckout(checkoutUserId, "pro", amount, checkoutEnv, async (target, options) => {
    assert.notEqual(options.method, "POST");
    if (options.method !== "GET") return checkoutFetch(target, options);
    assert.equal(target, "https://api.razorpay.com/v1/subscriptions/" + nextId);
    return Response.json({ ...providerRecord, id: nextId, notes: { adhikaar_attempt: nextAttempt.attemptId },
      short_url: newCheckout.checkoutUrl, status: "created", paid_count: 1 });
  });
  assert.equal(paidBeforeWebhook.status, "review_required");
  assert.equal((await sandboxCheckoutStatus(checkoutUserId)).linkAvailable, false);
  console.log("Sandbox cancellation passed: account ownership, test keys, retry after lost response, durable cancellation and a new test checkout.");
  const { rows: [failedUser] } = await pool.query("insert into users(email,name,role,password_hash,is_platform_admin) values ($1,'Failure fixture','citizen','fixture',true) returning id", [suffix + "@failure.example.test"]);
  failedUserId = failedUser.id;
  let failedPosts = 0;
  const ambiguousFetch = async (target, options) => {
    if (options.method !== "POST") return checkoutFetch(target, options);
    failedPosts++;
    throw new Error("Synthetic connection lost after creation");
  };
  await assert.rejects(createSandboxCheckout(failedUserId, "pro", amount, checkoutEnv, ambiguousFetch), /connection lost/);
  assert.equal((await createSandboxCheckout(failedUserId, "pro", amount, checkoutEnv, ambiguousFetch)).status, "review_required");
  assert.equal(failedPosts, 1);
  const orphan = await sandboxCheckoutStatus(failedUserId);
  assert.equal(orphan.subscriptionId, null);
  assert.equal(orphan.linkAvailable, false);
  const remoteId = "sub_recover" + suffix;
  const fixture = {
    id: remoteId, entity: "subscription", plan_id: "plan_checkout0", status: "active",
    quantity: 1, total_count: 12, notes: { adhikaar_attempt: orphan.attemptId },
    short_url: "https://rzp.io/rzp/neverExposeOnRecovery",
  };
  let lookups = 0;
  const readOnly = (record = fixture) => async (target, options) => {
    lookups++;
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(target, "https://api.razorpay.com/v1/subscriptions/" + remoteId);
    return Response.json(record);
  };
  const recover = (overrides = {}) => recoverSandboxCheckout(failedUserId, remoteId, checkoutEnv, readOnly({ ...fixture, ...overrides }));
  assert.equal(await recoverSandboxCheckout(userId, remoteId, checkoutEnv, readOnly()), "forbidden");
  assert.equal(await recoverSandboxCheckout(failedUserId, remoteId, { ...checkoutEnv, RAZORPAY_KEY_ID: "rzp_live_fixture" }, readOnly()), "unavailable");
  assert.equal(await recoverSandboxCheckout(failedUserId, "../subscriptions", checkoutEnv, readOnly()), "unavailable");
  assert.equal(lookups, 0);
  for (const mismatch of [{ notes: {} }, { notes: { adhikaar_attempt: randomUUID() } }, { plan_id: "plan_other" }, { quantity: 2 }, { total_count: 1 }, { id: "sub_other" }]) {
    assert.equal(await recover(mismatch), "review_required");
    assert.equal((await sandboxCheckoutStatus(failedUserId)).subscriptionId, null);
  }
  assert.deepEqual(await Promise.all([recover(), recover()]), ["linked", "linked"]);
  const linked = await sandboxCheckoutStatus(failedUserId);
  assert.equal(linked.subscriptionId, remoteId);
  assert.equal(linked.linkAvailable, false);
  const { rows: [binding] } = await pool.query("select s.mode,u.subscription_plan,a.checkout_url from razorpay_subscriptions s join users u on u.id=s.user_id join razorpay_checkout_attempts a on a.subscription_id=s.subscription_id where s.user_id=$1", [failedUserId]);
  assert.deepEqual(binding, { mode: "test", subscription_plan: "free", checkout_url: null });
  assert.equal((await createSandboxCheckout(failedUserId, "pro", amount, checkoutEnv, ambiguousFetch)).status, "review_required");
  assert.equal(failedPosts, 1);
  console.log("Test recovery passed: staff binding, provider note and plan checks, concurrent retries, no duplicate checkout or paid entitlement.");
  console.log("Sandbox checkout passed: staff-only, exact price, test-only keys, durable binding, duplicate prevention and ambiguous provider response protection.");
} finally {
  await pool.query("delete from razorpay_webhook_events where subscription_id=$1", [subscriptionId]);
  await pool.query("delete from razorpay_subscriptions where subscription_id=$1", [subscriptionId]);
  if (failedUserId) {
    await pool.query("delete from razorpay_checkout_attempts where user_id=$1", [failedUserId]);
    await pool.query("delete from razorpay_subscriptions where user_id=$1", [failedUserId]);
    await pool.query("delete from users where id=$1", [failedUserId]);
  }
  if (checkoutUserId) {
    await pool.query("delete from razorpay_checkout_attempts where user_id=$1", [checkoutUserId]);
    await pool.query("delete from razorpay_subscriptions where user_id=$1", [checkoutUserId]);
    await pool.query("delete from users where id=$1", [checkoutUserId]);
  }
  if (userId) await pool.query("delete from users where id=$1", [userId]);
  await pool.end();
}
