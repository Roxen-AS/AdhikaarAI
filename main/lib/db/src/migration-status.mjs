import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

if (!process.env.DATABASE_URL) {
  console.error("Set DATABASE_URL to the database you want to inspect.");
  process.exit(1);
}

const requireCurrent = process.argv.includes("--require-current");
const migrations = new URL("../migrations/", import.meta.url);
const journal = JSON.parse(await readFile(new URL("meta/_journal.json", migrations), "utf8"));
const expected = await Promise.all(journal.entries.map(async ({ tag, when }) => {
  const source = await readFile(new URL(`${tag}.sql`, migrations), "utf8");
  const lf = source.replace(/\r\n/g, "\n");
  const hashes = [lf, lf.replace(/\n/g, "\r\n")].map((sql) =>
    createHash("sha256").update(sql).digest("hex"));
  return { tag, when, hashes };
}));

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
try {
  await client.connect();
  await client.query("begin isolation level repeatable read read only");
  const { rows: [schema] } = await client.query(`
    select to_regclass('drizzle.__drizzle_migrations') is not null as has_history,
           to_regclass('public.users') is not null as has_accounts,
           exists (select 1 from pg_tables where schemaname = 'public') as has_tables
  `);
  const { rows: applied } = schema.has_history
    ? await client.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at, id")
    : { rows: [] };
  await client.query("commit");

  if (applied.length === 0 && schema.has_tables) {
    console.error("Public tables exist without tracked migrations. Reconcile the schema on a database branch before applying the baseline.");
    process.exitCode = 1;
  } else if (applied.some(({ hash, created_at }, index) => {
    const migration = expected[index];
    return !migration || Number(created_at) !== migration.when || !migration.hashes.includes(hash);
  })) {
    console.error("Database migration history differs from this checkout. Verify the branch and applied SQL before deploying.");
    process.exitCode = 1;
  } else if (applied.length > 0 && !schema.has_accounts) {
    console.error("Migration history exists but the public users table is missing.");
    process.exitCode = 1;
  } else if (applied.length < expected.length) {
    if (requireCurrent) process.exitCode = 1;
    console.log(`Pending migrations: ${expected.slice(applied.length).map(({ tag }) => tag).join(", ")}`);
  } else {
    console.log(`All ${applied.length} migration records match this checkout. Check API readiness separately.`);
  }
} catch (error) {
  console.error("Could not inspect database migration history.", error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await client.end();
}
