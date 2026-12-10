import pg from "pg";

const email = process.env["PLATFORM_ADMIN_EMAIL"]?.trim().toLowerCase();
if (!process.env["DATABASE_URL"]) throw new Error("DATABASE_URL is required");
if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  throw new Error("Set PLATFORM_ADMIN_EMAIL to an existing staff account");
}

const pool = new pg.Pool({ connectionString: process.env["DATABASE_URL"], max: 1 });
try {
  const result = await pool.query(
    "update users set is_platform_admin = true where email = $1 returning id",
    [email],
  );
  if (result.rowCount !== 1) throw new Error("No account matched PLATFORM_ADMIN_EMAIL; create and verify the staff account first");
  console.log(`Platform review access enabled for account #${result.rows[0].id}.`);
} finally {
  await pool.end();
}
