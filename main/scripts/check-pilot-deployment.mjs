import { nativeApiOrigin } from "../artifacts/adhikaar/src/lib/native-api-origin.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { LEGAL_DOCUMENT_VERSIONS } from "../lib/api-zod/src/legal-acceptance.ts";

const origin = new URL(process.argv[2] ?? "");
const localCi = origin.protocol === "http:" && origin.hostname === "127.0.0.1";
// The mobile CI fixture uses a temporary CA and a loopback TLS proxy for secure cookies.
const mobileFixture = process.env.PILOT_SMOKE_LOCAL_TLS === "true"
  && origin.hostname === "127.0.0.1" && origin.protocol === "https:" && origin.port
  && process.argv[2] === origin.origin && process.env.NODE_EXTRA_CA_CERTS
  && ["android", "ios"].includes(process.env.PILOT_SMOKE_CLIENT);
if ((!localCi && !mobileFixture && !nativeApiOrigin(process.argv[2])) || origin.username || origin.password
  || origin.pathname !== "/" || origin.search || origin.hash) {
  throw new Error("Provide the HTTPS origin of the pilot deployment or a loopback HTTP origin for CI.");
}

const expectedCommit = process.argv[3]?.toLowerCase();
if (expectedCommit !== undefined && !/^[a-f0-9]{40}$/.test(expectedCommit)) {
  throw new Error("Provide the full 40-character Git commit SHA as the optional second argument.");
}

const requireInvites = process.env.PILOT_SMOKE_REQUIRE_INVITES;
if (requireInvites !== undefined && !["true", "false"].includes(requireInvites)) {
  throw new Error("PILOT_SMOKE_REQUIRE_INVITES must be true or false.");
}
const checkEmailConfiguration = requireInvites === "true" || process.env.PILOT_SMOKE_CHECK_EMAIL_CONFIGURATION === "true";
if (checkEmailConfiguration && localCi) {
  throw new Error("The email configuration probe requires an HTTPS staging origin.");
}

const testEmail = process.env.PILOT_SMOKE_EMAIL;
const testPassword = process.env.PILOT_SMOKE_PASSWORD;
const testRole = process.env.PILOT_SMOKE_ROLE ?? "citizen";
const nativeOrigins = { android: "https://localhost", ios: "capacitor://localhost" };
const testClient = process.env.PILOT_SMOKE_CLIENT ?? "web";
if (testClient !== "web" && !Object.hasOwn(nativeOrigins, testClient)) {
  throw new Error("PILOT_SMOKE_CLIENT must be web, android or ios.");
}
const authenticatedOrigin = nativeOrigins[testClient] ?? origin.origin;

async function authenticatedRequest(path, options) {
  const response = await request(path, {
    ...options,
    headers: { Origin: authenticatedOrigin, ...options?.headers },
  });
  if (testClient !== "web") {
    assert.equal(response.headers.get("access-control-allow-origin"), authenticatedOrigin, path);
    assert.equal(response.headers.get("access-control-allow-credentials"), "true", path);
  }
  return response;
}
if (testRole !== "citizen" && testRole !== "lawyer") {
  throw new Error("PILOT_SMOKE_ROLE must be citizen or lawyer.");
}
if (Boolean(testEmail) !== Boolean(testPassword)) {
  throw new Error("Set both PILOT_SMOKE_EMAIL and PILOT_SMOKE_PASSWORD to test a disposable staging account.");
}
if (testEmail && localCi) {
  throw new Error("The authenticated pilot check requires HTTPS.");
}

async function request(path, options) {
  const response = await fetch(new URL(path, origin), {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(!localCi && path === "/" ? 120_000 : 15_000),
  });
  if (response.headers.get("cf-mitigated") === "challenge") {
    await response.body?.cancel();
    throw new Error(`The hosting edge challenged ${path} (HTTP ${response.status}). This request did not reach Adhikaar.AI. Check the service from a normal browser and review the hosting edge settings before retrying the smoke test.`);
  }
  return response;
}

const home = await request("/");
assert.equal(home.status, 200, "Homepage status");
assert.match(home.headers.get("content-type") ?? "", /^text\/html\b/i);
assert.match(home.headers.get("cache-control") ?? "", /\bno-store\b/i, "Homepage must not be stored");
const html = await home.text();
assert.match(html, /<title>[^<]*Adhikaar\.AI/i, "Homepage title");
for (const path of ["/index.html", "/auth", "/verify-email", "/reset-password", "/delete-account"]) {
  const page = await request(path);
  assert.equal(page.status, 200, `${path} status`);
  assert.match(page.headers.get("cache-control") ?? "", /\bno-store\b/i, `${path} shell must not be stored`);
  assert.equal(await page.text(), html, `${path} serves the same app shell`);
}

const entry = /<script\b[^>]*\bsrc="([^"]+\.js)"/i.exec(html)?.[1];
assert.ok(entry && new URL(entry, origin).origin === origin.origin, "Same-origin JavaScript entry");
const bundle = await request(entry);
assert.equal(bundle.status, 200, "JavaScript entry status");
assert.match(bundle.headers.get("content-type") ?? "", /javascript/i);
assert.match(bundle.headers.get("cache-control") ?? "", /\bimmutable\b/i, "Versioned JavaScript must be cacheable");
await bundle.body?.cancel();
console.log("Homepage, account routes, and JavaScript entry are served.");

const health = await request("/api/healthz");
assert.equal(health.status, 200, "Database readiness");
assert.equal((await health.json()).status, "ok", "Readiness response");
if (expectedCommit) {
  const webCommit = /<meta name="adhikaar-commit" content="([a-f0-9]{40})"/.exec(html)?.[1];
  if (webCommit !== expectedCommit) {
    console.error(`Web revision mismatch. Expected ${expectedCommit}, received ${webCommit ?? "no web revision"}.`);
    process.exitCode = 1;
  }
  const actualCommit = health.headers.get("x-adhikaar-commit");
  if (actualCommit !== expectedCommit) {
    console.error(`Deployed API commit mismatch. Expected ${expectedCommit}, received ${actualCommit ?? "no commit header"}.`);
    process.exitCode = 1;
  } else {
    console.log(`Deployed API commit matches ${expectedCommit}.`);
  }
}
if (!process.exitCode) {
  const missingAsset = await request("/assets/adhikaar-missing-smoke-chunk.js");
  assert.equal(missingAsset.status, 404, "Missing build assets must return 404");
  assert.match(missingAsset.headers.get("cache-control") ?? "", /\bno-store\b/i);
  await missingAsset.body?.cancel();
  console.log("Missing build assets return an uncached 404.");
  await verifyPilot();
}

async function verifyPilot() {
  const signup = await request("/api/auth/signup-status");
  assert.equal(signup.status, 200, "Signup status endpoint");
  const { available, inviteOnly, accountEmailAvailable, message } = await signup.json();
  assert.equal(signup.headers.get("cache-control")?.split(",").some(value => value.trim() === "no-store"), true, "Signup status must not be cached");
  assert.equal(typeof accountEmailAvailable, "boolean", "Missing account email availability");
  if (available === false) {
    assert.equal(inviteOnly, false, "Paused signup cannot accept invitations");
    assert.ok(typeof message === "string" && message.trim(), "Missing signup pause reason");
  } else {
    assert.equal(available, true, "Missing signup availability");
    assert.equal(inviteOnly, true, "Public registration must be closed");
    assert.equal(message, null, "Available signup cannot report a pause reason");
  }
  assert.equal((await request("/api/lawyers")).status, 503, "Lawyer discovery should be gated");
  console.log("Database is ready, public signup is closed, and lawyer discovery is gated.");

  if (requireInvites === "true" && (available !== true || inviteOnly !== true)) {
    throw new Error("Pilot onboarding is closed. Check the approved legal documents, public contacts, account email and unique pilot invitations. Keep public registration disabled.");
  }

  if (inviteOnly === true) {
    const uninvited = await request("/api/auth/signup", {
      method: "POST",
      headers: { Origin: origin.origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: `pilot-gate-${randomUUID()}@example.test`,
        password: randomUUID(),
        name: "Synthetic pilot gate check",
        role: "citizen",
        acceptedTerms: true,
        acknowledgedPrivacyNotice: true,
        termsVersion: LEGAL_DOCUMENT_VERSIONS.terms,
        privacyNoticeVersion: LEGAL_DOCUMENT_VERSIONS.privacyNotice,
      }),
    });
    assert.equal(uninvited.status, 403, "Invite-only signup must reject an otherwise valid request without an invitation");
    assert.equal((await uninvited.json()).code, "INVITATION_REQUIRED",
      "A generic HTTP denial cannot verify the invitation gate");
    console.log("Invite-only signup rejected an uninvited account request.");
  }

  const session = await request("/api/auth/me");
  assert.equal(session.status, 401, "Session endpoint requires authentication");
  assert.match(session.headers.get("cache-control") ?? "", /\bno-store\b/i, "Session response must not be stored");
  assert.equal(session.headers.has("set-cookie"), false, "Anonymous session checks must not create a cookie");
  for (const path of [
    "/api/support/mine",
    "/api/connections",
    "/api/connections/1/messages",
    "/api/connections/1/messages?page=latest",
    "/api/legal-sources",
    "/api/legal-sources/1",
    "/api/openai/conversations",
  ]) {
    const anonymous = await request(path);
    assert.equal(anonymous.status, 401, path + " requires authentication");
    assert.match(anonymous.headers.get("cache-control") ?? "", /\bno-store\b/i, path);
    assert.equal(anonymous.headers.has("set-cookie"), false, path + " must not create an anonymous session");
    await anonymous.body?.cancel();
  }
  console.log("Anonymous access denied for support, connections, both message formats, source reviews and legal chat.");
  if (!localCi) {
    assert.match(home.headers.get("strict-transport-security") ?? "", /\bmax-age=[1-9]\d*/i, "Public pilot must advertise HSTS");
  }
  const originlessLogin = await request("/api/auth/login", { method: "POST" });
  assert.equal(originlessLogin.status, 403, "A state-changing request without an origin must be rejected");
  const wrongOrigin = await request("/api/auth/login", {
    method: "OPTIONS",
    headers: { Origin: "https://untrusted.invalid", "Access-Control-Request-Method": "POST" },
  });
  assert.equal(wrongOrigin.status, 403, "Untrusted origin preflight must be forbidden");
  assert.equal(wrongOrigin.headers.has("access-control-allow-origin"), false, "Untrusted origin must not receive CORS access");
  assert.deepEqual(await wrongOrigin.json(), { error: "Request origin is not allowed." });
  console.log("Anonymous session access, cache headers, and cross-origin restrictions passed.");

  for (const nativeOrigin of Object.values(nativeOrigins)) {
    const preflight = await request("/api/auth/login", {
      method: "OPTIONS",
      headers: {
        Origin: nativeOrigin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.ok(preflight.ok, `Login preflight for ${nativeOrigin}`);
    assert.equal(preflight.headers.get("access-control-allow-origin"), nativeOrigin);
    assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
    assert.match(preflight.headers.get("access-control-allow-methods") ?? "", /\bPOST\b/);
    assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /\bcontent-type\b/i);
  }
  console.log("Android and iOS login preflights allow credentials.");

  if (checkEmailConfiguration) {
    const failures = []
    for (const path of ["/api/auth/email/resend-verification", "/api/auth/password-reset/request"]) {
      const response = await request(path, {
        method: "POST",
        headers: { Origin: origin.origin, "Content-Type": "application/json" },
        // A missing email exercises the configuration gate without sending mail.
        body: "{}",
      });
      const status = response.status;
      await response.body?.cancel();
      if (status !== 202) failures.push(path + " returned HTTP " + status + " (expected 202)");
    }
    if (accountEmailAvailable !== true) failures.push("Signup status does not report account email as available");
    if (failures.length) {
      throw new Error("Account email readiness failed. " + failures.join(". ") + ". Check RESEND_API_KEY, AUTH_EMAIL_FROM and AUTH_PUBLIC_URL in Render. No email was sent.");
    }
    console.log("Transactional email configuration passed both request gates. No email was sent.");
  }


  if (testEmail && testPassword) {
    const login = await authenticatedRequest("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: testPassword }),
    });
    assert.equal(login.status, 200, "The disposable account must be verified and have accepted the current terms");
    const sessionCookie = login.headers.getSetCookie().find(value => value.startsWith("connect.sid="));
    assert.ok(sessionCookie, "Login issued a session cookie");
    const cookie = sessionCookie.split(";", 1)[0];
    try {
      assert.ok(/;\s*Secure\b/i.test(sessionCookie), "Session cookie uses Secure");
      assert.ok(/;\s*HttpOnly\b/i.test(sessionCookie), "Session cookie uses HttpOnly");
      assert.ok(/;\s*SameSite=None(?:;|$)/i.test(sessionCookie), "Session cookie supports the native app origins");
      const me = await authenticatedRequest("/api/auth/me", { headers: { Cookie: cookie } });
      assert.equal(me.status, 200, "Session is recognized");
      const account = await me.json();
      assert.ok(account.email === testEmail.trim().toLowerCase(), "Session belongs to the test account");
      assert.equal(account.role, testRole, "Session belongs to the expected account role");
      assert.ok(!account.isPlatformAdmin, "Use a disposable account without staff permissions");
      if (process.env.PILOT_SMOKE_EXPECT_AI_PAUSED === "true") {
        const status = await authenticatedRequest("/api/openai/status", { headers: { Cookie: cookie } });
        assert.equal(status.status, 200);
        const ai = await status.json();
        assert.equal(ai.available, false, "AI must remain paused until provider review");
        assert.match(ai.reason, /provider.*reviewed/i);
        const newConversation = await authenticatedRequest("/api/openai/conversations", {
          method: "POST",
          headers: { Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({ title: "Synthetic AI privacy check", mode: testRole, language: "en" }),
        });
        assert.equal(newConversation.status, 503, "Unreviewed AI provider must block new conversations");
        assert.deepEqual(await newConversation.json(), { error: ai.reason });
        const conversationId = process.env.PILOT_SMOKE_EXISTING_CONVERSATION;
        if (conversationId) {
          const message = await authenticatedRequest(`/api/openai/conversations/${conversationId}/messages`, {
            method: "POST",
            headers: { Cookie: cookie, "Content-Type": "application/json" },
            body: JSON.stringify({ content: "Synthetic AI privacy check", mode: testRole, language: "en" }),
          });
          assert.equal(message.status, 503, "Unreviewed AI provider must block existing conversations");
          assert.deepEqual(await message.json(), { error: ai.reason });
        }
      }
      const plans = await authenticatedRequest("/api/plans/me", { headers: { Cookie: cookie } });
      assert.equal(plans.status, 200, "Account can load plan details");
      assert.match(plans.headers.get("cache-control") ?? "", /\bno-store\b/i, "Plan responses must not be stored");
      const plan = await plans.json();
      assert.equal(plan.role, testRole, "Plan belongs to the expected account role");
      assert.equal(plan.currentPlan, "free", "Test account is on Free");
      assert.equal(plan.upgradeAvailable, false, "Paid upgrades are disabled");
      const expectedFreeLimit = testRole === "citizen" ? 10 : 20;
      assert.equal(plan.monthlyAiRequests.limit, expectedFreeLimit, "Free AI limit matches the account role");
      assert.equal(plan.lawyersPerSearch, testRole === "citizen" ? 3 : null, "Free directory access matches the account role");
      assert.deepEqual(plan.plans.map(({ tier, amountPaise }) => [tier, amountPaise]), [["free", 0], ["pro", 49900], ["max", 79900], ["ultra", 99900]]);
      for (const tier of plan.plans) {
        assert.deepEqual(Object.keys(tier).sort(), ["amountPaise", "lawyersPerSearch", "monthlyAiRequests", "tier"],
          "Pilot plans advertise the approved price and entitlements");
      }
      const verification = await authenticatedRequest("/api/verification/status", { headers: { Cookie: cookie } });
      assert.equal(verification.status, 200, "Account can load verification status");
      const verificationState = await verification.json();
      assert.equal(verificationState.role, testRole, "Verification status belongs to the expected account role");
      assert.equal(verificationState.status, "unverified", "Use a disposable account with no identity or enrollment verification");
      if (testRole === "citizen") {
        assert.equal(verificationState.available, false, "Aadhaar verification is disabled");
      }
      const support = await authenticatedRequest("/api/support/mine", { headers: { Cookie: cookie } });
      assert.equal(support.status, 200, "Account can load support history");
      assert.match(support.headers.get("cache-control") ?? "", /\bno-store\b/i);
      const history = await support.json();
      assert.equal(typeof history.submissionAvailable, "boolean", "Support intake availability is reported");
      assert.deepEqual(history.requests, [], "Use a disposable account without support requests");
      assert.deepEqual(history.events, [], "Disposable account must have no support events");
      const supportQueue = await authenticatedRequest("/api/support/admin", { headers: { Cookie: cookie } });
      assert.equal(supportQueue.status, 403, "Only staff can access the support queue");
      await supportQueue.body?.cancel();
      const reviewQueue = await authenticatedRequest("/api/verification/lawyers/pending", { headers: { Cookie: cookie } });
      assert.equal(reviewQueue.status, 403, "Only staff can access the enrollment review queue");
      await reviewQueue.body?.cancel();
      const readWallet = async () => {
        const response = await authenticatedRequest("/api/wallet", { headers: { Cookie: cookie } });
        assert.equal(response.status, 200, "Account can load wallet history");
        assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/i, "Wallet responses must not be stored");
        return response.json();
      };
      assert.deepEqual(await readWallet(), { balance: 0, transactions: [] }, "Use a disposable test account with an empty wallet");
      for (const [path, expectedStatus] of [
        ["/api/verification/citizen/start", testRole === "citizen" ? 503 : 403],
        ...testRole === "citizen" ? [["/api/verification/lawyer/submit", 403]] : [],
        ["/api/wallet/topup", 503],
        ["/api/wallet/withdraw", 503],
        ["/api/wallet/pay-consultation", 503],
      ]) {
        const response = await authenticatedRequest(path, {
          method: "POST",
          headers: { Cookie: cookie },
        });
        assert.equal(response.status, expectedStatus, `${path} respects the role and pilot restrictions`);
        await response.body?.cancel();
      }
      assert.deepEqual(await readWallet(), { balance: 0, transactions: [] }, "Disabled payment requests must leave the wallet empty");
      const currentPlan = await authenticatedRequest("/api/plans/me", { headers: { Cookie: cookie } });
      assert.equal(currentPlan.status, 200);
      const afterPayment = await currentPlan.json();
      assert.equal(afterPayment.currentPlan, "free", "Disabled wallet actions must preserve the Free plan");
      assert.equal(afterPayment.upgradeAvailable, false, "Disabled wallet actions must preserve the upgrade restriction");
    } finally {
      const logout = await authenticatedRequest("/api/auth/logout", {
        method: "POST",
        headers: { Cookie: cookie },
      });
      assert.equal(logout.status, 200, "Test session signed out");
    }
    const ended = await authenticatedRequest("/api/auth/me", { headers: { Cookie: cookie } });
    assert.equal(ended.status, 401, "Signed-out session can no longer access the account");
    console.log(`Authenticated session (${testClient}), Free plan, verification and payment gates, unchanged wallet, support access, and sign-out passed.`);
  }
}
