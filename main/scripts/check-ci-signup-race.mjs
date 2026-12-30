import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { LEGAL_DOCUMENT_VERSIONS as v } from "../lib/api-zod/src/legal-acceptance.ts";

const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/adhikaar_ci");
assert.equal(url.search, "");
const { Client } = createRequire(new URL("../lib/db/package.json", import.meta.url))("pg");
const db = new Client({ connectionString: url.href });
const port = Number(process.env.PORT);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
const base = "http://127.0.0.1:" + port + "/api";
await db.connect();
try {
  const invited = process.argv[2] === "--invited";
  const email = invited ? process.env.CI_INVITE_EMAIL : "race-" + randomUUID() + "@example.invalid";
  assert.match(email ?? "", /^race-[a-f0-9-]{36}@example\.invalid$/);
  const signup = (invitationCode, address = email, name = "Synthetic QA") => fetch(base + "/auth/signup", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: address, invitationCode, password: randomUUID(), role: "citizen", name,
      acceptedTerms: true, acknowledgedPrivacyNotice: true,
      termsVersion: v.terms, privacyNoticeVersion: v.privacyNotice,
    }),
  });
  const code = invited ? process.env.CI_INVITE_CODE : undefined;
  if (invited) {
    assert.match(code ?? "", /^[A-Za-z0-9_-]{32}$/);
    const other = "other-" + randomUUID() + "@example.invalid";
    const mismatch = await signup(code, other);
    assert.equal(mismatch.status, 403);
    assert.equal((await mismatch.json()).code, "INVITATION_REQUIRED");
    assert.equal((await db.query("select id from users where email=$1", [other])).rowCount, 0);
    console.log("A valid invitation for another email was rejected without creating an account.");
    assert.equal((await signup((code[0] === "x" ? "y" : "x").repeat(32))).status, 403);
  }
  const unsafeName = await signup(code, email, "OTP: 432123");
  assert.equal(unsafeName.status, 400);
  assert.match((await unsafeName.json()).error, /Remove identity numbers/);
  assert.equal((await db.query("select id from users where email=$1", [email])).rowCount, 0);
  const responses = await Promise.all([signup(code), signup(code)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, invited ? 403 : 409]);
  if (invited) {
    const rejected = responses.find(r => r.status === 403);
    assert.equal((await rejected.json()).code, "INVITATION_REDEEMED");
    const replay = await signup(code);
    assert.equal(replay.status, 403);
    assert.equal((await replay.json()).code, "INVITATION_REDEEMED");
    const redeemed = await db.query("select count(*)::int as n from pilot_invite_redemptions where code_hash=$1", [createHash("sha256").update(code).digest("hex")]);
    assert.equal(redeemed.rows[0].n, 1);
  }
  const result = await db.query(`
    select count(*)::int as accounts,
      (select count(*)::int from wallets where user_id in (select id from users where email=$1)) as wallets,
      (select count(*)::int from user_legal_acceptances where user_id in (select id from users where email=$1)) as documents
    from users where email=$1`, [email]);
  assert.deepEqual(result.rows[0], { accounts: 1, wallets: 1, documents: 2 });
  console.log("Concurrent signup passed:", responses.map(r => r.status), "one account, one wallet, two document records.");
} finally {
  await db.end();
}
