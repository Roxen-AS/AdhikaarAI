import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createServer } from "node:https";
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
const [key, cert] = await Promise.all([readFile(process.argv[2]), readFile(process.argv[3])]);
const proxy = createServer({ key, cert }, (incoming, outgoing) => {
  const target = httpRequest({
    hostname: backend.hostname, port: backend.port, path: incoming.url, method: incoming.method,
    headers: { ...incoming.headers, "x-forwarded-proto": "https" },
  }, (result) => {
    outgoing.writeHead(result.statusCode, result.headers);
    result.pipe(outgoing);
  });
  target.on("error", () => outgoing.writeHead(502).end());
  target.setTimeout(10_000, () => target.destroy());
  incoming.pipe(target);
});

await db.connect();
try {
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  for (const [role, mobile] of [["citizen", "android"], ["lawyer", "ios"]]) {
    const email = `${mobile}-${randomUUID()}@example.test`;
    const password = randomUUID();
    const hash = await bcrypt.hash(password, 12);
    const { rows: [{ id }] } = await db.query(
      "insert into users (email, name, role, password_hash) values ($1, $2, $3, $4) returning id",
      [email, "Mobile CI test", role, hash],
    );
    await db.query("insert into wallets (user_id) values ($1)", [id]);
    if (role === "lawyer") await db.query("insert into lawyer_profiles (user_id) values ($1)", [id]);
    await db.query(
      "insert into user_legal_acceptances (user_id, document_type, document_version) values ($1, 'terms', $2), ($1, 'privacy_notice', $3)",
      [id, LEGAL_DOCUMENT_VERSIONS.terms, LEGAL_DOCUMENT_VERSIONS.privacyNotice],
    );
    const { rows: [conversation] } = await db.query(
      "insert into conversations (user_id, title, mode, language) values ($1, 'Synthetic AI privacy check', $2, 'en') returning id",
      [id, role],
    );
    const origin = `https://127.0.0.1:${proxy.address().port}`;
    const child = spawn(process.execPath, ["scripts/check-pilot-deployment.mjs", origin, process.env.RENDER_GIT_COMMIT], {
      stdio: "inherit",
      env: {
        ...process.env, PILOT_SMOKE_LOCAL_TLS: "true", NODE_EXTRA_CA_CERTS: process.argv[3], PILOT_SMOKE_EMAIL: email,
        PILOT_SMOKE_PASSWORD: password, PILOT_SMOKE_ROLE: role, PILOT_SMOKE_CLIENT: mobile,
        PILOT_SMOKE_EXPECT_AI_PAUSED: "true", PILOT_SMOKE_EXISTING_CONVERSATION: String(conversation.id),
      },
    });
    assert.equal((await once(child, "exit"))[0], 0, `${mobile} authenticated pilot check`);
    const { rows: [stored] } = await db.query(`
      select (select count(*)::int from conversations where user_id = $1) as conversations,
             (select count(*)::int from messages where conversation_id = $2) as messages,
             (select count(*)::int from monthly_usage where user_id = $1) as usage,
             (select count(*)::int from ai_request_reservations where user_id = $1) as reservations
    `, [id, conversation.id]);
    assert.deepEqual(stored, { conversations: 1, messages: 0, usage: 0, reservations: 0 });
    console.log(`${mobile}: paused AI left conversation history and usage unchanged.`);
  }
} finally {
  if (proxy.listening) await new Promise((resolve) => proxy.close(resolve));
  await db.end();
}
