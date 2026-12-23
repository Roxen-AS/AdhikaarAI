import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, razorpayCheckoutAttempts, razorpaySubscriptions, users } from "@workspace/db";
import { matchesRazorpayPlan, readRazorpayPlans, type RazorpayPlan } from "./razorpay-billing";

const cycleCount = 12;

export function sandboxCheckoutPlans(env: NodeJS.ProcessEnv): RazorpayPlan[] | null {
  if (env.RAZORPAY_SANDBOX_CHECKOUT_ENABLED !== "true" || env.RAZORPAY_RECONCILIATION_ENABLED !== "true" ||
      env.RAZORPAY_WEBHOOK_ENABLED !== "true" || !env.RAZORPAY_WEBHOOK_SECRET?.trim() ||
      !env.RAZORPAY_KEY_ID?.trim().startsWith("rzp_test_") || !env.RAZORPAY_KEY_SECRET?.trim()) return null;
  try { return readRazorpayPlans(env); } catch { return null; }
}

/** Create only sandbox subscriptions. A failed or ambiguous POST is never retried automatically. */
export async function createSandboxCheckout(userId: number, tier: "pro" | "max" | "ultra", expectedAmountPaise: number, env: NodeJS.ProcessEnv, request: typeof fetch = fetch) {
  const plans = sandboxCheckoutPlans(env);
  if (!plans) return { status: "unavailable" } as const;
  const [account] = await db.select({ role: users.role, admin: users.isPlatformAdmin }).from(users).where(eq(users.id, userId));
  if (!account?.admin) return { status: "forbidden" } as const;
  const plan = plans.find(item => item.role === account.role && item.tier === tier);
  if (!plan || plan.amountPaise !== expectedAmountPaise) return { status: "price_changed" } as const;
  const authorization = "Basic " + Buffer.from(env.RAZORPAY_KEY_ID!.trim() + ":" + env.RAZORPAY_KEY_SECRET!.trim()).toString("base64");
  const headers = { Authorization: authorization, "Content-Type": "application/json" };
  const response = await request("https://api.razorpay.com/v1/plans/" + plan.id, { headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok || !matchesRazorpayPlan(plan, await response.json())) return { status: "unavailable" } as const;

  const attemptId = randomUUID();
  const expiresAt = new Date(Math.floor(Date.now() / 1000 + 3600) * 1000);
  const reserved = await db.transaction(async tx => {
    const [locked] = await tx.select({ role: users.role, admin: users.isPlatformAdmin }).from(users).where(eq(users.id, userId)).for("update");
    if (!locked?.admin || locked.role !== plan.role) return { status: "forbidden" } as const;
    const [existing] = await tx.select().from(razorpayCheckoutAttempts).where(eq(razorpayCheckoutAttempts.userId, userId));
    if (existing) {
      if (existing.planId === plan.id && existing.amountPaise === plan.amountPaise && existing.checkoutUrl && existing.subscriptionId && existing.expiresAt > new Date()) {
        return { status: "ready", checkoutUrl: existing.checkoutUrl, subscriptionId: existing.subscriptionId } as const;
      }
      return { status: "review_required" } as const;
    }
    const [previous] = await tx.select({ id: razorpaySubscriptions.subscriptionId }).from(razorpaySubscriptions)
      .where(and(eq(razorpaySubscriptions.userId, userId), eq(razorpaySubscriptions.mode, "test"))).limit(1);
    if (previous) return { status: "review_required" } as const;
    await tx.insert(razorpayCheckoutAttempts).values({ userId, attemptId, planId: plan.id, tier, amountPaise: plan.amountPaise, expiresAt });
    return { status: "reserved" } as const;
  });
  if (reserved.status !== "reserved") return reserved;

  const created = await request("https://api.razorpay.com/v1/subscriptions", {
    method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ plan_id: plan.id, quantity: 1, total_count: cycleCount, customer_notify: false,
      expire_by: expiresAt.getTime() / 1000, notes: { adhikaar_attempt: attemptId } }),
  });
  if (!created.ok) return { status: "review_required" } as const;
  const subscription = await created.json() as { id?: unknown; entity?: unknown; plan_id?: unknown; status?: unknown; quantity?: unknown; total_count?: unknown; notes?: { adhikaar_attempt?: unknown }; short_url?: unknown } | null;
  const checkoutUrl = subscription?.short_url;
  // Only provider-hosted HTTPS links from the authenticated create response may be returned.
  if (!subscription || subscription.entity !== "subscription" || typeof subscription.id !== "string" || !/^sub_[A-Za-z0-9]{1,96}$/.test(subscription.id) ||
      subscription.plan_id !== plan.id || subscription.status !== "created" || subscription.quantity !== 1 || subscription.total_count !== cycleCount ||
      subscription.notes?.adhikaar_attempt !== attemptId || typeof checkoutUrl !== "string" || !/^https:\/\/rzp\.io\/[A-Za-z0-9/_-]+$/.test(checkoutUrl)) {
    return { status: "review_required" } as const;
  }
  const subscriptionId = subscription.id;
  await db.transaction(async tx => {
    const [locked] = await tx.select({ id: razorpayCheckoutAttempts.attemptId }).from(razorpayCheckoutAttempts)
      .where(and(eq(razorpayCheckoutAttempts.userId, userId), eq(razorpayCheckoutAttempts.attemptId, attemptId))).for("update");
    if (!locked) throw new Error("Sandbox checkout reservation missing");
    await tx.insert(razorpaySubscriptions).values({ subscriptionId, userId, mode: "test", role: plan.role, tier, planId: plan.id, amountPaise: plan.amountPaise });
    await tx.update(razorpayCheckoutAttempts).set({ checkoutUrl, subscriptionId }).where(eq(razorpayCheckoutAttempts.userId, userId));
  });
  return { status: "ready", checkoutUrl, subscriptionId } as const;
}
