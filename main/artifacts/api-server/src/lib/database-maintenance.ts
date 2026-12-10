import { pool } from "@workspace/db";
import { logger } from "./logger";

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 1_000;
const MAX_BATCHES_PER_RUN = 10;

let cleanupTimer: NodeJS.Timeout | undefined;
let cleanupInProgress = false;

async function deleteExpiredRows(
  table: "auth_action_tokens" | "rate_limit_buckets" | "ai_request_reservations",
  keyColumn: "id" | "bucket_key",
): Promise<number> {
  let deleted = 0;

  for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
    const result = await pool.query(
      `with expired_rows as (
         select ${keyColumn}
         from ${table}
         where expires_at <= now()
         order by expires_at
         limit $1
         for update skip locked
       )
       delete from ${table} as records
       using expired_rows
       where records.${keyColumn} = expired_rows.${keyColumn}`,
      [CLEANUP_BATCH_SIZE],
    );

    deleted += result.rowCount ?? 0;
    if ((result.rowCount ?? 0) < CLEANUP_BATCH_SIZE) break;
  }

  return deleted;
}

async function runDatabaseMaintenance(): Promise<void> {
  if (cleanupInProgress) return;
  cleanupInProgress = true;

  try {
    const expiredTokens = await deleteExpiredRows("auth_action_tokens", "id");
    const expiredRateLimits = await deleteExpiredRows("rate_limit_buckets", "bucket_key");
    const expiredAiReservations = await deleteExpiredRows("ai_request_reservations", "id");

    if (expiredTokens > 0 || expiredRateLimits > 0 || expiredAiReservations > 0) {
      logger.info(
        { expiredTokens, expiredRateLimits, expiredAiReservations, batchLimitReached: Math.max(expiredTokens, expiredRateLimits, expiredAiReservations) >= CLEANUP_BATCH_SIZE * MAX_BATCHES_PER_RUN },
        "Expired authentication and rate-limit records removed",
      );
    }
  } catch (err) {
    logger.warn({ err }, "Database maintenance cleanup failed");
  } finally {
    cleanupInProgress = false;
  }
}

/** Starts bounded cleanup for records that are already unusable after expiry. */
export function startDatabaseMaintenance(): void {
  if (cleanupTimer) return;

  void runDatabaseMaintenance();
  cleanupTimer = setInterval(() => void runDatabaseMaintenance(), CLEANUP_INTERVAL_MS);
  cleanupTimer.unref();
}
