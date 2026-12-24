import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { LEGAL_DOCUMENT_VERSIONS } from "../lib/api-zod/src/legal-acceptance.ts";

const databaseUrl = new URL(process.env.DATABASE_URL);
const backend = new URL(process.env.BASE_URL);
assert.equal(databaseUrl.hostname, "127.0.0.1");
assert.equal(databaseUrl.pathname, "/adhikaar_ci");
assert.equal(backend.hostname, "127.0.0.1");
assert.equal(backend.protocol, "http:");

const { Client } = createRequire(new URL("../lib/db/package.json", import.meta.url))("pg");
const bcrypt = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url))("bcryptjs");
const db = new Client({ connectionString: databaseUrl.href, connectionTimeoutMillis: 5000 });
await db.connect();

const password = randomUUID();
const hash = await bcrypt.hash(password, 12);
const enrollment = "CI/" + randomUUID();
const request = (path, body, cookie, method = "POST") => fetch(new URL("/api" + path, backend), {
  method,
  headers: {
    Origin: "https://pilot.invalid", "X-Forwarded-Proto": "https", "Content-Type": "application/json",
    ...(cookie ? { Cookie: cookie } : {}),
  },
  body: JSON.stringify(body),
  signal: AbortSignal.timeout(15_000),
});

async function account(role, staff = false) {
  const email = randomUUID() + "@example.test";
  const { rows: [user] } = await db.query(
    "insert into users(email,name,role,password_hash,is_platform_admin) values ($1,'Synthetic CI user',$2,$3,$4) returning id",
    [email, role, hash, staff],
  );
  await db.query(
    "insert into user_legal_acceptances (user_id, document_type, document_version) values ($1,'terms',$2),($1,'privacy_notice',$3)",
    [user.id, LEGAL_DOCUMENT_VERSIONS.terms, LEGAL_DOCUMENT_VERSIONS.privacyNotice],
  );
  if (role === "lawyer") await db.query("insert into lawyer_profiles (user_id) values ($1)", [user.id]);
  const login = await request("/auth/login", { email, password });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  await login.body?.cancel();
  return { id: user.id, cookie };
}

try {
  const staff = await account("citizen", true);
  const lawyers = [await account("lawyer"), await account("lawyer")];
  const submissions = await Promise.all(lawyers.map(async (lawyer, index) => {
    const response = await request("/verification/lawyer/submit", {
      barId: index === 0 ? enrollment : enrollment.toUpperCase().replace("/", " / "),
      barCouncil: index === 0 ? "Synthetic Council" : "synthetic   council",
    }, lawyer.cookie);
    assert.equal(response.status, 200);
    return response.json();
  }));
  const approvals = await Promise.all(lawyers.map((lawyer, index) =>
    request("/verification/lawyer/" + lawyer.id + "/review", {
      status: "verified", expectedRevision: submissions[index].submittedAt,
      evidenceType: "state_council_confirmation", evidenceReference: "Synthetic CI evidence",
      note: "Synthetic approval race", confirmedEnrollmentMatch: true,
    }, staff.cookie),
  ));
  assert.deepEqual(approvals.map(response => response.status).sort(), [200, 409]);
  await Promise.all(approvals.map(response => response.body?.cancel()));
  const ids = lawyers.map(lawyer => lawyer.id);
  const { rows: [counts] } = await db.query(
    "select count(*) filter (where verified)::int as approved from lawyer_profiles where user_id = any($1::int[])",
    [ids],
  );
  assert.equal(counts.approved, 1);
  const { rows: [audit] } = await db.query(
    "select count(*)::int as total from lawyer_verification_reviews where lawyer_user_id = any($1::int[])",
    [ids],
  );
  assert.equal(audit.total, 1);
  console.log("Concurrent duplicate lawyer approvals produce one approved account and one audit decision.");
  const lawyer = lawyers[approvals.findIndex(response => response.status === 200)];
  const citizen = await account("citizen");
  const pending = await account("citizen");
  const { rows: [profile] } = await db.query("select verification_reviewed_at from lawyer_profiles where user_id=$1", [lawyer.id]);
  const { rows: [active, waiting] } = await db.query(
    "insert into connections(citizen_id,lawyer_id,status) values ($1,$3,'pending'),($2,$3,'pending') returning id,citizen_id",
    [citizen.id, pending.id, lawyer.id],
  );
  assert.equal(active.citizen_id, citizen.id);
  const decide = id => request("/connections/" + id, { status: "connected" }, lawyer.cookie, "PUT");
  const thread = "/connections/" + active.id + "/messages";
  const send = cookie => request(thread, { content: "Synthetic question" }, cookie);
  const read = (path, cookie) => request(path, undefined, cookie, "GET");
  assert.equal((await decide(active.id)).status, 200);
  assert.equal((await send(citizen.cookie)).status, 201);
  assert.equal((await (await read("/connections", lawyer.cookie)).json()).length, 2);
  const revoked = await request("/verification/lawyer/" + lawyer.id + "/review", {
    status: "revoked", expectedRevision: profile.verification_reviewed_at.toISOString(),
    evidenceType: "state_council_confirmation", evidenceReference: "Synthetic CI evidence",
    note: "Synthetic revocation",
  }, staff.cookie);
  assert.equal(revoked.status, 200);
  assert.deepEqual(await (await read("/connections", lawyer.cookie)).json(), []);
  assert.equal((await decide(waiting.id)).status, 403);
  assert.equal((await read(thread, lawyer.cookie)).status, 403);
  assert.equal((await read(thread + "?page=latest", lawyer.cookie)).status, 403);
  assert.equal((await send(lawyer.cookie)).status, 403);
  assert.equal((await send(citizen.cookie)).status, 403);
  const records = await (await read("/connections", citizen.cookie)).json();
  assert.equal(records[0].messagingPaused, true);
  assert.equal(records[0].lawyerProfile, null);
  const history = await (await read(thread, citizen.cookie)).json();
  assert.equal(history.length, 1);
  assert.equal(history[0].content, "Synthetic question");
  console.log("Revocation blocks existing lawyer sessions and new messages while preserving citizen history.");
} finally {
  await db.end();
}
