import { Router, type IRouter } from "express";
import { getTableConfig } from "drizzle-orm/pg-core";
import { HealthCheckResponse } from "@workspace/api-zod";
import {
  pool,
  aiRequestReservations,
  authActionTokens,
  pilotInviteRedemptions,
  callSessions,
  connections,
  conversations,
  lawyerCases,
  lawyerProfiles,
  lawyerVerificationReviews,
  legalSourceChunks,
  legalSourceReviews,
  legalSources,
  messages,
  monthlyUsage,
  platformMessages,
  rateLimitBuckets,
  razorpayCheckoutAttempts,
  razorpaySubscriptions,
  razorpayWebhookEvents,
  sessions,
  supportRequestEvents,
  supportRequests,
  userLegalAcceptances,
  users,
  wallets,
  walletTransactions,
} from "@workspace/db";
import { logger } from "../lib/logger";

const router: IRouter = Router();
const releaseCommit = process.env.RENDER_GIT_COMMIT?.toLowerCase();

// Read-only readiness check against the schema the current API build uses.
// Do not auto-apply DDL during startup or health checks.
const REQUIRED_TABLES = [
  pilotInviteRedemptions,
  aiRequestReservations,
  authActionTokens,
  callSessions,
  connections,
  conversations,
  lawyerCases,
  lawyerProfiles,
  lawyerVerificationReviews,
  legalSourceChunks,
  legalSourceReviews,
  legalSources,
  messages,
  monthlyUsage,
  platformMessages,
  rateLimitBuckets,
  razorpayCheckoutAttempts,
  razorpaySubscriptions,
  razorpayWebhookEvents,
  sessions,
  supportRequestEvents,
  supportRequests,
  userLegalAcceptances,
  users,
  wallets,
  walletTransactions,
];

const REQUIRED_COLUMNS = REQUIRED_TABLES.flatMap((table) => {
  const config = getTableConfig(table);
  return config.columns.map((column) => ({ table_name: config.name, column_name: column.name }));
});

router.get("/healthz", async (_req, res) => {
  try {
    // The API depends on PostgreSQL for sessions and all product workflows.
    // Checking every Drizzle table/column catches incomplete deployments before
    // users encounter route-specific 500s (for example, signup acceptance rows).
    const { rows: missingColumns } = await pool.query<{ table_name: string; column_name: string }>(
      `select expected.table_name, expected.column_name
       from jsonb_to_recordset($1::jsonb) as expected(table_name text, column_name text)
       left join information_schema.columns actual
         on actual.table_schema = current_schema()
        and actual.table_name = expected.table_name
        and actual.column_name = expected.column_name
       where actual.column_name is null
       order by expected.table_name, expected.column_name`,
      [JSON.stringify(REQUIRED_COLUMNS)],
    );
    if (missingColumns.length > 0) {
      logger.warn({ missingColumns }, "Database schema is incomplete for this API build");
      res.status(503).json({ error: "Service unavailable" });
      return;
    }
    const data = HealthCheckResponse.parse({ status: "ok" });
    if (releaseCommit && /^[a-f0-9]{40}$/.test(releaseCommit)) {
      res.setHeader("X-Adhikaar-Commit", releaseCommit);
    }
    res.json(data);
  } catch (err) {
    logger.warn({ err }, "Readiness check failed");
    res.status(503).json({ error: "Service unavailable" });
  }
});

export default router;
