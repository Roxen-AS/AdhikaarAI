import assert from "node:assert/strict";

const origin = new URL(process.argv[2] ?? "");
const localCi = origin.protocol === "http:" && origin.hostname === "127.0.0.1";
if ((!localCi && origin.protocol !== "https:") || origin.username || origin.password
  || origin.pathname !== "/" || origin.search || origin.hash) {
  throw new Error("Provide the HTTPS origin of the pilot deployment or a loopback HTTP origin for CI.");
}

function request(path, options) {
  return fetch(new URL(path, origin), {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(!localCi && path === "/" ? 120_000 : 15_000),
  });
}

const home = await request("/");
assert.equal(home.status, 200, "Homepage status");
assert.match(home.headers.get("content-type") ?? "", /^text\/html\b/i);
const html = await home.text();
assert.match(html, /<title>[^<]*Adhikaar\.AI/i, "Homepage title");
for (const path of ["/auth", "/verify-email", "/reset-password", "/delete-account"]) {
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
await bundle.body?.cancel();
console.log("Homepage, account routes, and JavaScript entry are served.");

const health = await request("/api/healthz");
assert.equal(health.status, 200, "Database readiness");
assert.equal((await health.json()).status, "ok", "Readiness response");
const signup = await request("/api/auth/signup-status");
assert.equal(signup.status, 200, "Signup status endpoint");
const { available, inviteOnly } = await signup.json();
assert.ok(available === false || (available === true && inviteOnly === true), "Public registration must be closed");
assert.equal((await request("/api/lawyers")).status, 503, "Lawyer discovery should be gated");
console.log("Database is ready, public signup is closed, and lawyer discovery is gated.");

const session = await request("/api/auth/me");
assert.equal(session.status, 401, "Session endpoint requires authentication");
assert.match(session.headers.get("cache-control") ?? "", /\bno-store\b/i, "Session response must not be stored");
assert.equal(session.headers.has("set-cookie"), false, "Anonymous session checks must not create a cookie");
if (!localCi) {
  assert.match(home.headers.get("strict-transport-security") ?? "", /\bmax-age=[1-9]\d*/i, "Public pilot must advertise HSTS");
}
const originlessLogin = await request("/api/auth/login", { method: "POST" });
assert.equal(originlessLogin.status, 403, "A state-changing request without an origin must be rejected");
const wrongOrigin = await request("/api/auth/login", {
  method: "OPTIONS",
  headers: { Origin: "https://untrusted.invalid", "Access-Control-Request-Method": "POST" },
});
assert.ok(!wrongOrigin.ok, "Untrusted origin preflight must fail");
assert.equal(wrongOrigin.headers.has("access-control-allow-origin"), false, "Untrusted origin must not receive CORS access");
console.log("Anonymous session access, cache headers, and cross-origin restrictions passed.");

for (const nativeOrigin of ["https://localhost", "capacitor://localhost"]) {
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
