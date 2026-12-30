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
  const read = (path, cookie) => request(path, undefined, cookie, "GET");
  for (const fields of [
    { barId: "२३४५ ६७८९ ०१२३" }, { barId: "DL/12\u200b34/2010" },
    { barCouncil: "PAN ABCDE1234F" }, { barCouncil: "OTP: 432123" },
  ]) {
    const rejected = await request("/verification/lawyer/submit", { barId: "DL/1234/2010", barCouncil: "Synthetic Council", ...fields }, lawyers[0].cookie);
    assert.equal(rejected.status, 400);
    await rejected.body?.cancel();
  }
  const untouched = await db.query("select bar_id,bar_council,verification_status from lawyer_profiles where user_id=$1", [lawyers[0].id]);
  assert.deepEqual(untouched.rows[0], { bar_id: null, bar_council: null, verification_status: "unverified" });
  const submissions = await Promise.all(lawyers.map(async (lawyer, index) => {
    const response = await request("/verification/lawyer/submit", {
      barId: index === 0 ? enrollment : enrollment.toUpperCase().replace("/", " / "),
      barCouncil: index === 0 ? "Synthetic Council" : "synthetic   council",
    }, lawyer.cookie);
    assert.equal(response.status, 200);
    return response.json();
  }));
  await db.query("update users set name=$1 where id=$2", ["OTP: 432123", lawyers[0].id]);
  const maskedQueue = await (await read("/verification/lawyers/pending", staff.cookie)).json();
  const maskedApplicant = maskedQueue.find(row => row.userId === lawyers[0].id);
  assert.equal(maskedApplicant.name, "[Sensitive information removed]");
  assert.equal(maskedApplicant.requiresCorrection, true);
  const blockedApproval = await request("/verification/lawyer/" + lawyers[0].id + "/review", {
    status: "verified", expectedRevision: submissions[0].submittedAt, confirmedEnrollmentMatch: true,
    evidenceType: "state_council_confirmation", evidenceReference: "Synthetic CI evidence",
    note: "Synthetic decision",
  }, staff.cookie);
  assert.equal(blockedApproval.status, 409);
  assert.match((await blockedApproval.json()).error, /corrected enrollment/);
  await db.query("update users set name=$1 where id=$2", ["Synthetic CI user", lawyers[0].id]);
  const pendingQueue = await read("/verification/lawyers/pending", staff.cookie);
  assert.equal(pendingQueue.status, 200);
  assert.ok((await pendingQueue.json()).some(row => row.userId === lawyers[0].id && row.barId === enrollment && row.barCouncil === "Synthetic Council"));
  for (const fields of [{ note: "Aadhaar: 2345 6789 0123" }, { evidenceReference: "API_KEY=fixture-only" }]) {
    const decision = await request("/verification/lawyer/" + lawyers[0].id + "/review", {
      status: "verified", expectedRevision: submissions[0].submittedAt, confirmedEnrollmentMatch: true,
      evidenceType: "state_council_confirmation", evidenceReference: "Synthetic CI evidence",
      note: "Synthetic decision", ...fields,
    }, staff.cookie);
    assert.equal(decision.status, 400);
    await decision.body?.cancel();
  }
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
  const legacy = await account("lawyer");
  const { rows: [old] } = await db.query(
    "update lawyer_profiles set bar_id=$1,bar_council=$2,verification_status='pending',verification_submitted_at=now() where user_id=$3 returning verification_submitted_at",
    ["2345 6789 0123", "Legacy Council", legacy.id],
  );
  const legacyQueue = await read("/verification/lawyers/pending", staff.cookie);
  const hidden = (await legacyQueue.json()).find(entry => entry.userId === legacy.id);
  assert.equal(hidden.requiresCorrection, true);
  assert.equal(hidden.barId, null);
  assert.equal(hidden.barCouncil, null);
  assert.equal((await read("/verification/lawyers/pending", legacy.cookie)).status, 403);
  const reviewLegacy = status => request("/verification/lawyer/" + legacy.id + "/review", {
    status, expectedRevision: old.verification_submitted_at.toISOString(), evidenceType: "state_council_confirmation",
    evidenceReference: "Synthetic CI evidence", note: "Please enter only the enrollment ID.", confirmedEnrollmentMatch: true,
  }, staff.cookie);
  const unsafeApproval = await reviewLegacy("verified");
  assert.equal(unsafeApproval.status, 409);
  assert.match((await unsafeApproval.json()).error, /corrected enrollment/i);
  assert.equal((await reviewLegacy("needs_changes")).status, 200);
  const corrected = await request("/verification/lawyer/submit", { barId: "DL/1234/2010", barCouncil: "Synthetic Council" }, legacy.cookie);
  assert.equal(corrected.status, 200);
  assert.equal((await corrected.json()).status, "pending");
  console.log("Legacy private numbers block approval, allow a correction request and accept resubmission.");
  const citizen = await account("citizen");
  // Exercise both support write paths with authenticated fixtures before any mail is sent.
  for (const [subject, description] of [
    ["OTP: 432123", "I need help signing into this account."],
    ["Account access", "My verification code is 432123"],
    ["Verification code", "432123 was rejected when signing in."],
  ]) {
    const rejected = await request("/support", { category: "account", subject, description }, citizen.cookie);
    assert.equal(rejected.status, 400);
    const rejection = await rejected.text();
    assert.match(rejection, /Remove passwords/);
    assert.doesNotMatch(rejection, /432123/);
  }
  const tickets = await db.query("select id from support_requests where user_id = $1", [citizen.id]);
  assert.equal(tickets.rowCount, 0);
  const { rows: [ticket] } = await db.query(
    "insert into support_requests (user_id, category, subject, description) values ($1, 'account', 'Login issue', 'I cannot sign into my account.') returning id, updated_at",
    [citizen.id],
  );
  try {
    const update = await request("/support/admin/" + ticket.id + "/update", {
      status: "resolved", message: "Please enter OTP: 432123", expectedUpdatedAt: ticket.updated_at.toISOString(),
    }, staff.cookie);
    assert.equal(update.status, 400);
    const updateError = await update.text();
    assert.match(updateError, /Remove credentials/);
    assert.doesNotMatch(updateError, /432123/);
    assert.equal((await db.query("select id from support_request_events where request_id = $1", [ticket.id])).rowCount, 0);
    assert.equal((await db.query("select status from support_requests where id = $1", [ticket.id])).rows[0].status, "open");
    // Seed historical content directly because new submissions reject these codes.
    await db.query("update support_requests set subject=$1, description=$2 where id=$3",
      ["Verification code", "432123 was rejected when signing in.", ticket.id]);
    await db.query("insert into support_request_events (request_id, to_status, public_message) values ($1, $2, $3)",
      [ticket.id, "open", "Please enter OTP: 432123"]);
    await db.query("update users set name=$1 where id=$2", ["OTP: 432123", citizen.id]);
    const mine = await (await read("/support/mine", citizen.cookie)).json();
    const queue = await (await read("/support/admin", staff.cookie)).json();
    const detail = await (await read("/support/admin/" + ticket.id, staff.cookie)).json();
    const queued = queue.requests.find(row => row.id === ticket.id);
    assert.equal(queued.userName, "[Sensitive information removed]");
    assert.equal(detail.request.userName, "[Sensitive information removed]");
    assert.ok(!("description" in queued));
    for (const row of [queued, detail.request, mine.requests.find(row => row.id === ticket.id)]) {
      assert.equal(row.subject, "[Sensitive information removed]");
      if ("description" in row) assert.equal(row.description, "[Sensitive information removed]");
    }
    assert.equal(mine.events.find(event => event.requestId === ticket.id).publicMessage, "[Sensitive information removed]");
    assert.equal(detail.events[0].publicMessage, "[Sensitive information removed]");
    assert.doesNotMatch(JSON.stringify([mine, queue, detail]), /432123/);
    console.log("Legacy support privacy passed for user history, staff queue and staff detail.");
  } finally {
    await db.query("update users set name=$1 where id=$2", ["Synthetic CI user", citizen.id]);
    await db.query("delete from support_requests where id = $1", [ticket.id]);
  }
  console.log("Support privacy passed for ticket subjects, descriptions, split codes and staff updates.");
  const privateProfile = await (await read("/lawyer/profile", lawyer.cookie)).json();
  assert.ok(privateProfile.barId && privateProfile.barCouncil);
  const savePublic = body => request("/lawyer/profile", body, lawyer.cookie, "PUT");
  for (const fields of [{ bio: "Aadhaar: 2345-6789-0123" }, { city: "Delhi OTP: 432123" }, { bio: "PAN ABCDE1234F" }]) {
    const rejected = await savePublic(fields);
    assert.equal(rejected.status, 400);
    await rejected.body?.cancel();
  }
  const saved = await savePublic({ bio: "Civil practice since 2010", city: "Delhi", barId: "ignore", barCouncil: "Other Council" });
  assert.equal(saved.status, 200);
  const updated = await saved.json();
  assert.equal(updated.barId, privateProfile.barId);
  assert.equal(updated.barCouncil, privateProfile.barCouncil);
  assert.equal(updated.bio, "Civil practice since 2010");
  assert.equal(updated.verified, true);
  if (process.env.LAWYER_DIRECTORY_ENABLED === "true") {
    const blockedNote = await request("/connections", { lawyerId: lawyer.id, note: "OTP: 432123" }, citizen.cookie);
    assert.equal(blockedNote.status, 400);
    assert.equal((await blockedNote.json()).code, "SENSITIVE_CONTENT");
    assert.equal((await db.query("select id from connections where citizen_id = $1", [citizen.id])).rowCount, 0);
    const before = await read("/lawyers/" + lawyer.id, citizen.cookie);
    assert.equal(before.status, 200);
    assert.equal((await before.json()).bio, "Civil practice since 2010");
    await db.query("update lawyer_profiles set state=$1,practice_areas=$2,profile_pic_url=$3 where user_id=$4",
      ["OTP: 123456", ["Criminal Law", "PAN ABCDE1234F"], "https://invalid.example/private", lawyer.id]);
    // Simulate older public fields written before the privacy checks.
    await db.query("update lawyer_profiles set bio=$1,city=$2 where user_id=$3", ["PAN ABCDE1234F", "OTP: 123456", lawyer.id]);
    await db.query("update users set name=$1 where id=$2", ["Synthetic Aadhaar: 2345-6789-0123", lawyer.id]);
    const detailPath = "/lawyers/" + lawyer.id;
    const directory = await read("/lawyers", citizen.cookie);
    const detail = await read(detailPath, citizen.cookie);
    assert.equal(directory.status, 200);
    assert.equal(detail.status, 200);
    for (const record of [(await directory.json()).find(item => item.userId === lawyer.id), await detail.json()]) {
      assert.equal(record.verified, true);
      assert.equal(record.name, "Advocate");
      assert.equal(record.bio, null);
      assert.equal(record.city, null);
      assert.equal(record.state, null);
      assert.equal(record.profilePicUrl, null);
      assert.deepEqual(record.practiceAreas, ["Criminal Law"]);
      for (const key of ["barCouncil", "barId", "verificationNote", "verificationReviewedAt", "email", "evidenceReference"]) {
        assert.ok(!(key in record), key + " must stay out of discovery");
      }
    }
    console.log("Enabled directory list and detail withhold enrollment data from citizens.");
  } else {
    assert.equal((await read("/lawyers", citizen.cookie)).status, 503);
    assert.equal((await read("/lawyers/" + lawyer.id, citizen.cookie)).status, 503);
  }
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
  await db.query("update connections set note = $1 where id = $2", ["OTP: 432123", active.id]);
  const decision = await decide(active.id);
  assert.equal(decision.status, 200);
  assert.equal((await decision.json()).note, "[Sensitive information removed]");
  const listed = await (await read("/connections", lawyer.cookie)).json();
  assert.equal(listed.find(row => row.id === active.id).note, "[Sensitive information removed]");
  for (const cookie of [citizen.cookie, lawyer.cookie]) {
    const blockedMessage = await request(thread, { content: "OTP: 432123" }, cookie);
    assert.equal(blockedMessage.status, 400);
    assert.equal((await blockedMessage.json()).code, "SENSITIVE_CONTENT");
  }
  assert.equal((await send(citizen.cookie)).status, 201);
  assert.equal((await (await read("/connections", lawyer.cookie)).json()).length, 2);
  const { rows: [legacyMessage] } = await db.query(
    "insert into platform_messages(connection_id,sender_id,content) values ($1,$2,$3) returning id",
    [active.id, lawyer.id, "OTP: 432123"],
  );
  for (const cookie of [citizen.cookie, lawyer.cookie]) {
    for (const suffix of ["", "?page=latest"]) {
      const result = await (await read(thread + suffix, cookie)).json();
      const rows = suffix ? result.messages : result;
      const masked = rows.find(row => row.id === legacyMessage.id);
      assert.equal(masked.content, "[Sensitive information removed]");
      assert.equal(masked.flagged, true);
      assert.doesNotMatch(JSON.stringify(rows), /432123/);
    }
  }
  console.log("Legacy connection notes and both history formats mask credentials for participants.");
  const revoked = await request("/verification/lawyer/" + lawyer.id + "/review", {
    status: "revoked", expectedRevision: profile.verification_reviewed_at.toISOString(),
    evidenceType: "state_council_confirmation", evidenceReference: "Synthetic CI evidence",
    note: "Synthetic revocation",
  }, staff.cookie);
  assert.equal(revoked.status, 200);
  if (process.env.LAWYER_DIRECTORY_ENABLED === "true") {
    assert.equal((await read("/lawyers/" + lawyer.id, citizen.cookie)).status, 404);
    assert.equal((await (await read("/lawyers", citizen.cookie)).json()).some(row => row.userId === lawyer.id), false);
  }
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
  assert.equal(history.length, 2);
  assert.equal(history.find(row => row.id === legacyMessage.id).content, "[Sensitive information removed]");
  assert.ok(history.some(row => row.content === "Synthetic question"));
  console.log("Revocation blocks existing lawyer sessions and new messages while preserving citizen history.");
} finally {
  await db.end();
}
