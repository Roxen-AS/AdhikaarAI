import { and, count, eq, gt, sql } from "drizzle-orm";
import { aiRequestReservations, db, monthlyUsage } from "@workspace/db";

import { monthlyPlanPricesPaise, type PlanTier } from "./lib/razorpay-billing";

export type AccountRole = "citizen" | "lawyer";
export type { PlanTier } from "./lib/razorpay-billing";

interface SubscriptionRecord {
  subscriptionPlan?: string | null;
  subscriptionStatus?: string | null;
  subscriptionEndsAt?: Date | string | null;
}

const PLAN_ENTITLEMENTS = {
  citizen: {
    free: { monthlyAiRequests: 10, lawyersPerSearch: 3 },
    pro: { monthlyAiRequests: 100, lawyersPerSearch: 10 },
    max: { monthlyAiRequests: 300, lawyersPerSearch: 25 },
    ultra: { monthlyAiRequests: 500, lawyersPerSearch: 50 },
  },
  lawyer: {
    free: { monthlyAiRequests: 20, lawyersPerSearch: 0 },
    pro: { monthlyAiRequests: 200, lawyersPerSearch: 0 },
    max: { monthlyAiRequests: 1000, lawyersPerSearch: 0 },
    ultra: { monthlyAiRequests: 1500, lawyersPerSearch: 0 },
  },
} as const;

export function activePlan(record: SubscriptionRecord): PlanTier {
  const requested = record.subscriptionPlan;
  if (requested !== "pro" && requested !== "max" && requested !== "ultra") return "free";
  if (record.subscriptionStatus !== "active" || !record.subscriptionEndsAt) return "free";
  const expiry = new Date(record.subscriptionEndsAt).getTime();
  return Number.isFinite(expiry) && expiry > Date.now() ? requested : "free";
}

export function planEntitlements(role: AccountRole, tier: PlanTier) {
  return PLAN_ENTITLEMENTS[role][tier];
}

export function publicPlans(role: AccountRole) {
  return Object.entries(PLAN_ENTITLEMENTS[role]).map(([tier, entitlements]) => ({
    tier,
    ...entitlements,
    amountPaise: monthlyPlanPricesPaise[tier as PlanTier],
  }));
}

export interface AiUsageReservation {
  id: string | null;
  tier: PlanTier;
  used: number;
  limit: number;
  periodStart: string;
  periodEnd: string;
}

const reservationLifetimeMs = 5 * 60_000;

export async function reserveAiRequest(
  userId: number,
  role: AccountRole,
  subscription: SubscriptionRecord,
): Promise<AiUsageReservation> {
  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    .toISOString()
    .slice(0, 10);
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const tier = activePlan(subscription);
  const limit = planEntitlements(role, tier).monthlyAiRequests;

  return db.transaction(async (tx) => {
    await tx.insert(monthlyUsage).values({ userId, periodStart }).onConflictDoNothing();
    const [usage] = await tx.select({ used: monthlyUsage.aiRequests }).from(monthlyUsage)
      .where(and(eq(monthlyUsage.userId, userId), eq(monthlyUsage.periodStart, periodStart))).for("update");
    const [active] = await tx.select({ total: count() }).from(aiRequestReservations).where(and(
      eq(aiRequestReservations.userId, userId),
      eq(aiRequestReservations.periodStart, periodStart),
      gt(aiRequestReservations.expiresAt, sql`clock_timestamp()`),
    ));
    const details = { tier, used: usage.used, limit, periodStart, periodEnd: periodEnd.toISOString() };
    if (usage.used + active.total >= limit) return { ...details, id: null };
    const [reservation] = await tx.insert(aiRequestReservations).values({
      userId, periodStart, expiresAt: sql`clock_timestamp() + ${reservationLifetimeMs} * interval '1 millisecond'`,
    }).returning({ id: aiRequestReservations.id });
    return { ...details, id: reservation.id };
  });
}

export async function releaseAiRequest(id: string): Promise<void> {
  await db.delete(aiRequestReservations).where(eq(aiRequestReservations.id, id));
}
