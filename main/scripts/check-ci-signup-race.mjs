import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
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
  const email = randomUUID() + "@example.invalid";
  const signup = () => fetch(base + "/auth/signup", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email, password: randomUUID(), role: "citizen", name: "Synthetic QA",
      acceptedTerms: true, acknowledgedPrivacyNotice: true,
      termsVersion: v.terms, privacyNoticeVersion: v.privacyNotice,
    }),
  });
  const responses = await Promise.all([signup(), signup()]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  const result = await db.query(`
    select count(*)::int as accounts,
      (select count(*)::int from wallets where user_id in (select id from users where email=$1)) as wallets,
      (select count(*)::int from user_legal_acceptances where user_id in (select id from users where email=$1)) as documents
    from users where email=$1`, [email]);
  assert.deepEqual(result.rows[0], { accounts: 1, wallets: 1, documents: 2 });
  console.log("Concurrent signup returned 201 and 409 with one user, one wallet and two document records.");
} finally {
  await db.end();
}
