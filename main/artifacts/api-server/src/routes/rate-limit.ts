import { createHmac } from "node:crypto";
import { pool } from "@workspace/db";

interface RateLimitPolicy {
  scope: string;
  identifier: string;
  maxAttempts: number;
  windowSeconds: number;
}

let requestsSinceCleanup = 0;

function hashBucket(scope: string, identifier: string): string {
  const secret = process.env["RATE_LIMIT_HMAC_SECRET"]
    ?? process.env["SESSION_SECRET"]
    ?? "local-development-only-secret";
  return createHmac("sha256", secret)
    .update(`${scope}\u0000${identifier.trim().toLowerCase()}`)
    .digest("hex");
}

async function consumeBucket(policy: RateLimitPolicy): Promise<{ attempts: number; retryAfter: number }> {
  const bucketKey = hashBucket(policy.scope, policy.identifier);
  const result = await pool.query<{ attempts: number; retryAfter: number }>(
    `insert into rate_limit_buckets (bucket_key, window_started_at, attempt_count, expires_at)
     values ($1, now(), 1, now() + ($2::int * interval '2 seconds'))
     on conflict (bucket_key) do update set
       attempt_count = case
         when rate_limit_buckets.window_started_at <= now() - ($2::int * interval '1 second') then 1
         else rate_limit_buckets.attempt_count + 1
       end,
       window_started_at = case
         when rate_limit_buckets.window_started_at <= now() - ($2::int * interval '1 second') then now()
         else rate_limit_buckets.window_started_at
       end,
       expires_at = now() + ($2::int * interval '2 seconds')
     returning attempt_count as attempts,
       greatest(1, ceil(extract(epoch from (window_started_at + ($2::int * interval '1 second') - now()))))::int as "retryAfter"`,
    [bucketKey, policy.windowSeconds],
  );

  requestsSinceCleanup += 1;
  if (requestsSinceCleanup >= 500) {
    requestsSinceCleanup = 0;
    void pool.query("delete from rate_limit_buckets where expires_at < now()").catch(() => undefined);
  }
  return result.rows[0];
}

/** Shared PostgreSQL-backed fixed-window limits; identifiers are stored only as keyed hashes. */
export async function enforceRateLimits(
  req: any,
  res: any,
  policies: RateLimitPolicy[],
): Promise<boolean> {
  const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
  let longestRetryAfter = 0;
  let blocked = false;

  for (const policy of policies) {
    const result = await consumeBucket({ ...policy, identifier: policy.identifier || ip });
    if (result.attempts > policy.maxAttempts) {
      blocked = true;
      longestRetryAfter = Math.max(longestRetryAfter, result.retryAfter);
    }
  }

  if (!blocked) return false;
  res.set("Retry-After", String(longestRetryAfter));
  res.set("Cache-Control", "no-store");
  res.status(429).json({ error: "Too many attempts. Please wait before trying again." });
  return true;
}
