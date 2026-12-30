import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { LEGAL_DOCUMENT_VERSIONS } from "../lib/api-zod/src/legal-acceptance.ts";

const databaseUrl = new URL(process.env.DATABASE_URL);
assert.equal(databaseUrl.hostname, "127.0.0.1");
assert.equal(databaseUrl.pathname, "/adhikaar_ci");
const { Client } = createRequire(new URL("../lib/db/package.json", import.meta.url))("pg");
const bcrypt = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url))("bcryptjs");
const db = new Client({ connectionString: databaseUrl.href, connectionTimeoutMillis: 5000 });
await db.connect();

let reply = "Synthetic answer [1]";
let finishReason = "stop";
let modelCalls = 0;
let beforeReply;
let fallbackReply = "Unsupported fallback [9]";
let fallbackCalls = 0;
const [key, cert] = await Promise.all([readFile(process.argv[2]), readFile(process.argv[3])]);
const fallbackKey = randomUUID();
const webhookSecret = randomUUID();
const readPrompt = async req => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")).messages;
};
let primaryMessages, fallbackMessages;
const fallbackProvider = createHttpsServer({ key, cert }, async (req, res) => {
  if (req.headers.authorization !== "Bearer " + fallbackKey) {
    res.writeHead(401).end();
    return;
  }
  fallbackMessages = await readPrompt(req);
  fallbackCalls++;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end("data: " + JSON.stringify({
    choices: [{ delta: { content: fallbackReply }, finish_reason: "stop" }],
  }) + "\n\ndata: [DONE]\n\n");
});
const provider = createHttpsServer({ key, cert }, async (req, res) => {
  try {
    primaryMessages = await readPrompt(req);
    modelCalls++;
    await beforeReply?.();
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end("data: " + JSON.stringify({
      choices: [{ delta: { content: reply }, finish_reason: finishReason }],
    }) + "\n\ndata: [DONE]\n\n");
  } catch {
    res.writeHead(500).end();
  }
});

let api;
let apiExit;
try {
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  fallbackProvider.listen(0, "127.0.0.1");
  await once(fallbackProvider, "listening");
  const portProbe = createServer();
  portProbe.listen(0, "127.0.0.1");
  await once(portProbe, "listening");
  const port = portProbe.address().port;
  await new Promise(resolve => portProbe.close(resolve));

  // Intercept only the mail provider in the child process. A stalled delivery
  // must never hold the public response open or disclose account membership.
  const mailStub = `
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
      if (url !== "https://api.resend.com/emails") return originalFetch(url, options);
      const { text } = JSON.parse(options.body);
      process.send({ link: text.split(/\\s+/).find(part => part.startsWith("https://")).trim() });
      await new Promise(resolve => process.once("message", resolve));
      return new Response("{}", { status: 200 });
    };
  `;
  api = spawn(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(mailStub), "artifacts/api-server/dist/index.mjs"], {
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    env: {
      ...process.env, RESEND_API_KEY: "fixture-only", AUTH_EMAIL_FROM: "pilot@adhikaar-ci.in", AUTH_PUBLIC_URL: "https://pilot.invalid",
      PORT: String(port), NODE_ENV: "production",
      SESSION_SECRET: "synthetic-ci-legal-chat", RENDER_EXTERNAL_HOSTNAME: "pilot.invalid",
      AI_PROVIDER_PRIVACY_REVIEWED: "true", AI_FALLBACK_PRIVACY_REVIEWED: "true",
      RAZORPAY_WEBHOOK_ENABLED: "true", RAZORPAY_WEBHOOK_SECRET: webhookSecret,
      AI_FALLBACK_BASE_URL: "https://127.0.0.1:" + fallbackProvider.address().port + "/v1",
      AI_FALLBACK_API_KEY: fallbackKey, AI_FALLBACK_MODEL: "synthetic-fallback",
      NODE_EXTRA_CA_CERTS: process.argv[3],
      AI_INTEGRATIONS_OPENAI_BASE_URL: "https://127.0.0.1:" + provider.address().port + "/v1",
      AI_INTEGRATIONS_OPENAI_API_KEY: "synthetic-local-only",
      SERVE_WEB_APP: "false", LOG_LEVEL: "error",
    },
  });
  apiExit = once(api, "exit");
  const base = "http://127.0.0.1:" + port + "/api";
  let ready = false;
  for (let attempt = 0; attempt < 60 && api.exitCode === null && !ready; attempt++) {
    ready = await fetch(base + "/healthz", { signal: AbortSignal.timeout(1500) }).then(r => r.ok, () => false);
    if (!ready) await delay(250);
  }
  assert.ok(ready, "Synthetic API did not become ready");
  // Race two independent database sessions against the same one-use pilot code.
  const inviteHash = createHmac("sha256", randomUUID()).update("fixture").digest("hex");
  const claim = "insert into pilot_invite_redemptions(code_hash) values ($1) on conflict do nothing returning code_hash";
  const peer = new Client({ connectionString: databaseUrl.href, connectionTimeoutMillis: 5000 });
  await peer.connect();
  try {
    await db.query("begin");
    try {
      assert.equal((await db.query(claim, [inviteHash])).rowCount, 1);
    } finally {
      await db.query("rollback");
    }
    const results = await Promise.all([db.query(claim, [inviteHash]), peer.query(claim, [inviteHash])]);
    assert.equal(results[0].rowCount + results[1].rowCount, 1);
    assert.equal((await db.query(claim, [inviteHash])).rowCount, 0);
    console.log("Pilot code reusable after rollback, claimed once under contention and rejected on replay.");
  } finally {
    await peer.end();
    await db.query("delete from pilot_invite_redemptions where code_hash=$1", [inviteHash]);
  }
  // The provider sends signed server-to-server requests without browser Origin headers.
  const webhookPath = base + "/billing/razorpay/webhook";
  const eventId = "evt_" + randomUUID().replaceAll("-", "");
  const webhookBody = Buffer.from(JSON.stringify({
    entity: "event", event: "subscription.charged",
    payload: { subscription: { entity: { id: "sub_Fixture" } }, payment: { entity: { id: "pay_Fixture", email: "private@example.test" } } },
  }));
  const signature = createHmac("sha256", webhookSecret).update(webhookBody).digest("hex");
  const webhook = (body, sig, id = eventId) => fetch(webhookPath, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Razorpay-Signature": sig, "X-Razorpay-Event-Id": id },
    body, signal: AbortSignal.timeout(5000),
  });
  assert.equal((await webhook(webhookBody, "invalid")).status, 401);
  assert.equal((await webhook(Buffer.concat([webhookBody, Buffer.from(" ")]), signature)).status, 401);
  assert.equal((await webhook(webhookBody, signature, "")).status, 400);
  const deliveries = await Promise.all([webhook(webhookBody, signature), webhook(webhookBody, signature)]);
  assert.deepEqual(deliveries.map(response => response.status), [204, 204]);
  const { rows: queued } = await db.query(
    "select event_id,event_type,subscription_id,payment_id,processed_at from razorpay_webhook_events where event_id=$1", [eventId],
  );
  assert.deepEqual(queued, [{ event_id: eventId, event_type: "subscription.charged", subscription_id: "sub_Fixture", payment_id: "pay_Fixture", processed_at: null }]);
  console.log("Razorpay webhook regression passed: exact signature, no browser origin, tamper rejection, and concurrent delivery deduplication.");

  const request = (path, cookie, body) => fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      Origin: "https://pilot.invalid", "X-Forwarded-Proto": "https",
      ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json = async (path, expected, cookie, body) => {
    const response = await request(path, cookie, body);
    assert.equal(response.status, expected, path);
    return response.json();
  };
  const password = randomUUID();
  const hash = await bcrypt.hash(password, 12);
  async function account(role, staff = false) {
    const email = randomUUID() + "@example.test";
    const { rows: [user] } = await db.query(
      "insert into users(email,name,role,password_hash,is_platform_admin) values ($1,'Synthetic CI user',$2,$3,$4) returning id",
      [email, role, hash, staff],
    );
    await db.query(
      "insert into user_legal_acceptances (user_id,document_type,document_version) values ($1,'terms',$2),($1,'privacy_notice',$3)",
      [user.id, LEGAL_DOCUMENT_VERSIONS.terms, LEGAL_DOCUMENT_VERSIONS.privacyNotice],
    );
    if (role === "lawyer") await db.query("insert into lawyer_profiles (user_id,verified,verification_status,verification_reviewed_at) values ($1,true,'verified',now())", [user.id]);
    const login = await request("/auth/login", null, { email, password });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    await login.body?.cancel();
    return { id: user.id, cookie };
  }
  const staff = await account("lawyer", true);
  const citizen = await account("citizen");
  const recovery = await account("citizen");
  const { rows: [recipient] } = await db.query("update users set email_verified=false where id=$1 returning email", [recovery.id]);
  for (const [route, page, redeem] of [
    ["/auth/email/resend-verification", "verify-email", "/auth/email/verify"],
    ["/auth/password-reset/request", "reset-password", "/auth/password-reset"],
  ]) {
    const unknown = await json(route, 202, null, { email: randomUUID() + "@example.test" });
    const delivered = once(api, "message", { signal: AbortSignal.timeout(8000) });
    const known = await request(route, null, { email: recipient.email });
    assert.equal(known.status, 202);
    assert.deepEqual(await known.json(), unknown);
    const [{ link }] = await delivered;
    api.send("release");
    const action = new URL(link);
    assert.equal(action.origin, "https://pilot.invalid");
    assert.equal(action.pathname, "/" + page);
    assert.equal(action.search, "");
    const token = action.hash.slice(1);
    assert.match(token, /^[\w-]{43}$/);
    const payload = { token, password: randomUUID() };
    const other = page === "verify-email" ? "/auth/password-reset" : "/auth/email/verify";
    await json(other, 400, null, payload);
    const cookie = page === "reset-password" ? recovery.cookie : null;
    const results = await Promise.all([request(redeem, cookie, payload), request(redeem, cookie, payload)]);
    assert.deepEqual(results.map(response => response.status).sort(), [200, 400]);
    if (page === "reset-password") {
      const success = results.find(response => response.status === 200);
      assert.equal((await success.clone().json()).sessionRevoked, true);
      assert.match(success.headers.get("set-cookie") ?? "", /connect\.sid=;/);
    }
    for (const response of results) await response.body?.cancel();
    await json(redeem, 400, null, payload);
    const purpose = page === "verify-email" ? "verify_email" : "password_reset";
    await db.query("update auth_action_tokens set consumed_at=null, expires_at=now()-interval '1 minute' where user_id=$1 and purpose=$2", [recovery.id, purpose]);
    await json(redeem, 400, null, payload);
  }
  await json("/auth/me", 401, recovery.cookie);
  const otherReset = once(api, "message", { signal: AbortSignal.timeout(8000) });
  await json("/auth/password-reset/request", 202, citizen.cookie, { email: recipient.email });
  const [{ link: otherLink }] = await otherReset;
  api.send("release");
  const unrelated = await request("/auth/password-reset", citizen.cookie, {
    token: new URL(otherLink).hash.slice(1), password: randomUUID(),
  });
  assert.equal(unrelated.status, 200);
  assert.equal((await unrelated.json()).sessionRevoked, false);
  assert.doesNotMatch(unrelated.headers.get("set-cookie") ?? "", /connect\.sid=;/);
  assert.equal((await json("/auth/me", 200, citizen.cookie)).id, citizen.id);
  console.log("Password reset clears the matching browser session and preserves an unrelated account.");
  console.log("Account email checks passed: stalled provider, generic responses, purpose binding, concurrent redemption, expiry and revoked sessions.");
  const disabledCheckout = await json("/plans/me", 200, staff.cookie);
  assert.deepEqual(disabledCheckout.sandboxPlans, []);
  assert.equal(disabledCheckout.sandboxCheckout, null);
  assert.equal((await json("/plans/me", 200, citizen.cookie)).sandboxCheckout, null);
  await json("/plans/sandbox-recover", 401, null, { subscriptionId: "sub_Fixture" });
  await json("/plans/sandbox-recover", 400, staff.cookie, { subscriptionId: "https://rzp.io/fixture" });
  await json("/plans/sandbox-recover", 503, staff.cookie, { subscriptionId: "sub_Fixture" });
  await json("/plans/sandbox-cancel", 503, staff.cookie, { subscriptionId: "sub_Fixture", confirm: true });
  for (const account of [staff, citizen]) {
    const plans = await json("/plans/me", 200, account.cookie);
    assert.deepEqual(plans.plans.map(({ tier, amountPaise }) => [tier, amountPaise]), [["free", 0], ["pro", 49900], ["max", 79900], ["ultra", 99900]]);
  }
  await db.query("update users set subscription_plan='ultra', subscription_status='active', subscription_ends_at=now()+interval '1 day' where id=$1", [citizen.id]);
  const ultraPlan = await json("/plans/me", 200, citizen.cookie);
  assert.equal(ultraPlan.currentPlan, "ultra");
  assert.equal(ultraPlan.monthlyAiRequests.limit, 500);
  assert.equal(ultraPlan.lawyersPerSearch, 50);
  await db.query("update users set subscription_ends_at=now()-interval '1 second' where id=$1", [citizen.id]);
  assert.equal((await json("/plans/me", 200, citizen.cookie)).currentPlan, "free");
  await db.query("update users set subscription_plan='free', subscription_status='free', subscription_ends_at=null where id=$1", [citizen.id]);
  await json("/plans/sandbox-checkout", 503, staff.cookie, { tier: "pro", expectedAmountPaise: 10000, confirm: true });
  const billingFixture = await account("citizen");
  const billingSubscriptionId = "sub_" + randomUUID().replaceAll("-", "");
  await db.query("insert into razorpay_subscriptions(subscription_id,user_id,mode,role,tier,plan_id,amount_paise,reconcile_after) values ($1,$2,'test','citizen','pro','plan_Fixture',10000,now()+interval '1 day')", [billingSubscriptionId, billingFixture.id]);
  const wakeBody = Buffer.from(JSON.stringify({ entity: "event", event: "subscription.charged", payload: { subscription: { entity: { id: billingSubscriptionId } } } }));
  const wakeSig = createHmac("sha256", webhookSecret).update(wakeBody).digest("hex");
  assert.equal((await webhook(wakeBody, wakeSig, "evt_" + randomUUID().replaceAll("-", ""))).status, 204);
  const { rows: [scheduled] } = await db.query("select reconcile_after<=clock_timestamp() as due from razorpay_subscriptions where subscription_id=$1", [billingSubscriptionId]);
  assert.equal(scheduled.due, true);
  const billingPlan = await json("/plans/me", 200, billingFixture.cookie);
  assert.equal(billingPlan.currentPlan, "free");
  assert.equal(billingPlan.upgradeAvailable, false);
  await assert.rejects(db.query("delete from users where id=$1", [billingFixture.id]), error => ["23001", "23503"].includes(error.code) && error.constraint === "razorpay_subscriptions_user_id_users_id_fk");
  const deletion = await fetch(base + "/auth/account", {
    method: "DELETE", headers: { Origin: "https://pilot.invalid", "X-Forwarded-Proto": "https", Cookie: billingFixture.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ password, confirmation: "DELETE" }), signal: AbortSignal.timeout(10000),
  });
  assert.equal(deletion.status, 409);
  assert.match((await deletion.json()).error, /payment records/);
  console.log("Subscription binding regression passed: test-mode records grant no paid access and linked payment records require deletion review.");
  const marker = "syntheticfixture" + randomUUID().replaceAll("-", "");
  const source = (await db.query(
    "insert into legal_sources(title,citation,official_url,source_as_of,content_sha256) values ('Synthetic fixture','Synthetic citation','https://www.indiacode.nic.in/synthetic','Test version',$1) returning id",
    [marker],
  )).rows[0];
  await db.query("insert into legal_source_chunks(source_id,ordinal,heading,content) values($1,0,'Fixture',$2)", [source.id, marker + " original evidence"]);
  const sourcePath = "/legal-sources/" + source.id;
  const approve = async (reviewPath = sourcePath) => {
    const detail = await json(reviewPath, 200, staff.cookie);
    await json(reviewPath + "/review", 200, staff.cookie, {
      status: "active", confirmed: true, expectedDigest: detail.currentDigest,
      reviewNote: "Synthetic review compared the test fixture.",
    });
  };
  await approve();
  const originalStaff = await db.query("select name from users where id=$1", [staff.id]);
  try {
    await db.query("update users set name=$1 where id=$2", ["OTP: 432123", staff.id]);
    const reviewed = await json(sourcePath, 200, staff.cookie);
    assert.equal(reviewed.history[0].reviewerName, "[Sensitive information removed]");
    assert.equal(reviewed.history[0].reviewerUserId, staff.id);
  } finally {
    await db.query("update users set name=$1 where id=$2", [originalStaff.rows[0].name, staff.id]);
  }

  const conversation = await json("/openai/conversations", 201, citizen.cookie, { title: "Synthetic", mode: "citizen", language: "en" });
  const path = "/openai/conversations/" + conversation.id + "/messages";
  const prompt = content => ({ content, mode: "citizen", language: "en" });
  async function send() {
    const response = await request(path, citizen.cookie, prompt(marker));
    assert.equal(response.status, 200);
    return (await response.text()).split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)));
  }
  async function usage(expected) {
    const { rows: [counts] } = await db.query(`
      select (select coalesce(sum(ai_requests),0)::int from monthly_usage where user_id=$1) as used,
             (select count(*)::int from ai_request_reservations where user_id=$1) as reservations,
             (select count(*)::int from messages where conversation_id=$2) as messages
    `, [citizen.id, conversation.id]);
    assert.deepEqual(counts, { used: expected, reservations: 0, messages: expected * 2 });
  }
  const sensitive = await json(path, 400, citizen.cookie, prompt(marker + " Aadhaar number: 0000 0000 0000"));
  assert.match(sensitive.error, /remove identity numbers/i);
  // Keep privacy probes separate from the citizen rate-limit scenario.
  const privacyUser = await account("citizen");
  const privacyChat = await json("/openai/conversations", 201, privacyUser.cookie, { title: "Privacy", mode: "citizen", language: "en" });
  const privacyPath = "/openai/conversations/" + privacyChat.id + "/messages";
  for (const secret of [JSON.stringify({ password: "synthetic-secret" }), "Aadhaar: 1234\u20115678\u20119012", "PAN card: ABCDE1234F", "Aadhaar: ۱۲۳۴ ۵۶۷۸ ۹۰۱۲"]) {
    await json(privacyPath, 400, privacyUser.cookie, prompt(marker + " " + secret));
  }
  assert.deepEqual((await json("/openai/conversations/" + privacyChat.id, 200, privacyUser.cookie)).messages, []);
  assert.equal(modelCalls, 0);
  assert.equal(fallbackCalls, 0);
  await usage(0);

  await json(path, 422, citizen.cookie, prompt("unlikelyunknown" + randomUUID().replaceAll("-", "")));
  assert.equal(modelCalls, 0);
  assert.equal(fallbackCalls, 0);
  await usage(0);

  reply = "Unsupported answer [9]";
  assert.ok((await send())[0].error);
  await usage(0);
  reply = "PAN: ABCDE1234F [1]";
  fallbackReply = "UPI PIN is 1234 [1]";
  const blockedReply = (await send())[0];
  assert.ok(blockedReply.error);
  assert.doesNotMatch(JSON.stringify(blockedReply), /ABCDE1234F|1234/);
  await usage(0);
  fallbackReply = "Unsupported fallback [9]";
  reply = "Incomplete answer [1]";
  finishReason = "length";
  assert.ok((await send())[0].error);
  await usage(0);

  reply = "Synthetic answer [1]";
  finishReason = "stop";
  assert.equal((await send())[0].content, reply);
  await usage(1);
  assert.equal(fallbackCalls, 3, "Only failed primary attempts should reach the fallback");

  const safeHistory = "Earlier public question " + randomUUID();
  const privateHistory = randomUUID();
  await db.query("insert into messages(conversation_id,role,content) values ($1,'user',$2),($1,'user',$3)",
    [conversation.id, safeHistory, JSON.stringify({ password: privateHistory })]);
  reply = "Primary failed [9]";
  fallbackReply = "Synthetic fallback answer [1]";
  assert.equal((await send())[0].content, fallbackReply);
  assert.equal(fallbackCalls, 4);
  for (const context of [primaryMessages, fallbackMessages]) {
    assert.ok(context.some(message => message.content === safeHistory), "Safe history must reach the model");
    assert.ok(!JSON.stringify(context).includes(privateHistory), "Sensitive history must stay local");
  }
  const removed = await db.query("delete from messages where conversation_id=$1 and content in ($2,$3)",
    [conversation.id, safeHistory, JSON.stringify({ password: privateHistory })]);
  assert.equal(removed.rowCount, 2);
  await usage(2);

  reply = "Synthetic answer [1]";
  beforeReply = async () => {
    await db.query("update legal_source_chunks set content = content || ' changed' where source_id=$1", [source.id]);
    await approve();
  };
  assert.match((await send())[0].error, /source review changed/i);
  await usage(2);
  assert.equal(fallbackCalls, 4);
  const history = await json("/openai/conversations/" + conversation.id, 200, citizen.cookie);
  assert.ok(history.messages.find(message => message.role === "assistant").sources[0].reviewUnavailable);
  beforeReply = undefined;
  for (const [title, query, wrongYear] of [
    ["The Bharatiya Sakshya Adhiniyam, 2023", "Explain section 7 of BSA", "Section 7 of BSA 2022"],
    ["The Consumer Protection Act, 2019", "Section 7 of the Consumer Protection Act, 2019", "Section 7 of the Consumer Protection Act, 1986"],
  ]) {
    const { rows: [act] } = await db.query(
      "insert into legal_sources(title,citation,official_url,source_as_of,content_sha256) values ($1,$1,'https://www.indiacode.nic.in/synthetic','Test version',$2) returning id",
      [title, randomUUID()],
    );
    await db.query("insert into legal_source_chunks(source_id,ordinal,section,heading,content) values($1,0,'7','Fixture','Synthetic cross-reference to section 8 of BSA and section 8 of the Consumer Protection Act, 2019')", [act.id]);
    await db.query(`insert into legal_source_chunks(source_id,ordinal,section,heading,content)
      select $1,n,case when n=55 then '9' else '7' end,'Fixture','Synthetic text ' || n
      from generate_series(1,55) as n`, [act.id]);
    await approve("/legal-sources/" + act.id);
    const probe = await account("citizen");
    const probeChat = await json("/openai/conversations", 201, probe.cookie, { title: "Source check", mode: "citizen", language: "en" });
    const probePath = "/openai/conversations/" + probeChat.id + "/messages";
    if (title.includes("Sakshya")) {
      const comparison = await request(probePath, probe.cookie, prompt(query + " and section 9 of BSA"));
      assert.equal(comparison.status, 200, "Long section must not crowd out another requested section");
      const first = (await comparison.text()).split("\n").find(line => line.startsWith("data: "));
      const { sources } = JSON.parse(first.slice(6));
      assert.ok(sources.length <= 5);
      assert.deepEqual(new Set(sources.map(source => source.section)), new Set(["7", "9"]));

    }
    const beforeMissingSection = [modelCalls, fallbackCalls];
    await json(probePath, 422, probe.cookie, prompt("BSA Section 8"));
    await json(probePath, 422, probe.cookie, prompt("Sections 7 and 8 of BSA"));
    await json(probePath, 422, probe.cookie, prompt(query.replace("section 7", "section 8").replace("Section 7", "Section 8")));
    await json(probePath, 422, probe.cookie, prompt(query + " and section 8 of BSA"));
    assert.deepEqual([modelCalls, fallbackCalls], beforeMissingSection, "A cross-reference cannot substitute for the requested section");
    await json(path, 422, citizen.cookie, prompt(wrongYear));
    const answer = await request(path, citizen.cookie, prompt(query));
    assert.equal(answer.status, 200);
    const events = (await answer.text()).split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)));
    assert.ok(events[0].sources.some(source => source.id === act.id && source.section === "7"), query);
  }
  await usage(4);
  const { rows: [wordSource] } = await db.query(
    "insert into legal_sources(title,citation,official_url,source_as_of,content_sha256) values ('Synthetic linguistic fixture','Synthetic citation','https://www.indiacode.nic.in/synthetic','Test version',$1) returning id",
    [randomUUID()],
  );
  await db.query("insert into legal_source_chunks(source_id,ordinal,section,heading,content) values($1,0,'4','Fixture','complaint procedures what is the')", [wordSource.id]);
  await approve("/legal-sources/" + wordSource.id);
  const privateMarker = "privatefixture" + randomUUID().replaceAll("-", "");
  const { rows: [privateSource] } = await db.query(
    "insert into legal_sources(title,citation,official_url,source_as_of,content_sha256) values ('Synthetic privacy fixture','Synthetic citation','https://www.indiacode.nic.in/synthetic','Test version',$1) returning id",
    [randomUUID()],
  );
  await db.query("insert into legal_source_chunks(source_id,ordinal,heading,content) values($1,0,'Fixture',$2)", [privateSource.id, privateMarker + " UPI PIN is 1234"]);
  await approve("/legal-sources/" + privateSource.id);
  const privateChat = await json("/openai/conversations", 201, staff.cookie, { title: "Synthetic", mode: "lawyer", language: "en" });
  const callsBeforeScreening = [modelCalls, fallbackCalls];
  const screened = await json("/openai/conversations/" + privateChat.id + "/messages", 422, staff.cookie, { ...prompt(privateMarker), mode: "lawyer" });
  assert.match(screened.error, /safely use/i);
  assert.deepEqual([modelCalls, fallbackCalls], callsBeforeScreening);
  assert.deepEqual((await json("/openai/conversations/" + privateChat.id, 200, staff.cookie)).messages, []);

  const linguisticAnswer = await request(path, citizen.cookie, prompt("What is the complaint procedure?"));
  assert.equal(linguisticAnswer.status, 200);
  const linguisticEvents = (await linguisticAnswer.text()).split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)));
  assert.ok(linguisticEvents[0].sources.some(source => source.id === wordSource.id && source.section === "4"));
  await json(path, 422, citizen.cookie, prompt("what is the"));
  await json(path, 422, citizen.cookie, prompt("-unrelatedword"));
  await usage(5);
  await json(path, 400, citizen.cookie, prompt(" "));
  await json(path, 400, citizen.cookie, prompt("x".repeat(8001)));
  const staffPath = "/openai/conversations/" + privateChat.id + "/messages";
  beforeReply = async () => {
    await db.query("update lawyer_profiles set verification_reviewed_at=now() where user_id=$1", [staff.id]);
  };
  const interrupted = await request(staffPath, staff.cookie, { ...prompt(marker), mode: "lawyer" });
  assert.equal(interrupted.status, 200);
  assert.match(await interrupted.text(), /source review changed/i);
  beforeReply = undefined;
  assert.deepEqual((await json("/openai/conversations/" + privateChat.id, 200, staff.cookie)).messages, []);
  const callsBeforeAbuse = modelCalls;
  const fallbackCallsBeforeAbuse = fallbackCalls;
  assert.equal((await json(sourcePath, 200, staff.cookie)).reviewDue, true);
  const previous = await json("/openai/conversations/" + conversation.id, 200, citizen.cookie);
  assert.ok(previous.messages.find(message => message.role === "assistant").sources[0].reviewUnavailable);
  await json(path, 422, citizen.cookie, prompt(marker));
  await approve();
  assert.equal((await json(sourcePath, 200, staff.cookie)).reviewDue, false);
  let attemptBlocked = false;
  for (let attempt = 0; attempt < 25; attempt++) {
    const response = await request(path, citizen.cookie, prompt("unlikelyunknown" + randomUUID().replaceAll("-", "")));
    if (response.status === 429) {
      assert.ok(Number(response.headers.get("retry-after")) > 0);
      assert.match((await response.json()).error, /too many attempts/i);
      attemptBlocked = true;
      break;
    }
    assert.equal(response.status, 422);
    await response.body?.cancel();
  }
  assert.ok(attemptBlocked, "Repeated unmatched questions must be rate limited");
  assert.equal(modelCalls, callsBeforeAbuse);
  assert.equal(fallbackCalls, fallbackCallsBeforeAbuse);
  await usage(5);
  console.log("Legal chat regression passed: blocked credentials, unmatched query, invalid citation, incomplete response, valid answer, authenticated fallback, source revision during generation, explicit BSA/Consumer Protection Act retrieval, English question-word matching, and bounded query attempts.");
} finally {
  if (api && api.exitCode === null && api.signalCode === null) {
    api.kill();
    await apiExit;
  }
  if (provider.listening) await new Promise(resolve => provider.close(resolve));
  if (fallbackProvider.listening) await new Promise(resolve => fallbackProvider.close(resolve));
  await db.end();
}
