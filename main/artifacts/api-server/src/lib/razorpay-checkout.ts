import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, razorpayCheckoutAttempts, razorpaySubscriptions, users } from "@workspace/db";
import { matchesRazorpayPlan, readRazorpayPlans, type RazorpayPlan } from "./razorpay-billing";

const cycleCount = 12;
const hostedLink = /^https:\/\/rzp\.io\/[A-Za-z0-9/_-]+$/;

interface ProviderSubscription {
  id?: unknown;
  entity?: unknown;
  plan_id?: unknown;
  status?: unknown;
  quantity?: unknown;
  paid_count?: unknown;
  total_count?: unknown;
  notes?: { adhikaar_attempt?: unknown };
  short_url?: unknown;
}

function matchesAttempt(remote: ProviderSubscription | null, planId: string, attemptId: string) {
  return remote?.entity === "subscription" && remote.plan_id === planId && remote.quantity === 1 &&
    remote.total_count === cycleCount && remote.notes?.adhikaar_attempt === attemptId;
}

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
      if (existing.planId === plan.id && existing.amountPaise === plan.amountPaise && existing.tier === tier
          && existing.checkoutUrl && existing.subscriptionId && existing.expiresAt > new Date()) {
        return { status: "resume", subscriptionId: existing.subscriptionId, id: existing.attemptId,
          checkoutUrl: existing.checkoutUrl, expiresAt: existing.expiresAt } as const;
      }
      return { status: "review_required" } as const;
    }
    const [previous] = await tx.select({ id: razorpaySubscriptions.subscriptionId }).from(razorpaySubscriptions)
      .where(and(eq(razorpaySubscriptions.userId, userId), eq(razorpaySubscriptions.mode, "test"), isNull(razorpaySubscriptions.cancelledAt))).limit(1);
    if (previous) return { status: "review_required" } as const;
    await tx.insert(razorpayCheckoutAttempts).values({ userId, attemptId, planId: plan.id, tier, amountPaise: plan.amountPaise, expiresAt });
    return { status: "reserved" } as const;
  });
  if (reserved.status === "resume") {
    // A webhook may still be in transit. Read the exact binding outside the
    // transaction, then recheck local eligibility after the network round trip.
    const { subscriptionId, checkoutUrl } = reserved;
    if (!/^sub_[A-Za-z0-9]{1,96}$/.test(subscriptionId)) return { status: "review_required" } as const;
    const lookup = await request("https://api.razorpay.com/v1/subscriptions/" + subscriptionId, {
      method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    if (!lookup.ok) return { status: "unavailable" } as const;
    const remote = await lookup.json() as ProviderSubscription | null;
    if (!remote || remote.id !== subscriptionId || !matchesAttempt(remote, plan.id, reserved.id)) {
      return { status: "review_required" } as const;
    }
    if (remote.status !== "created" || remote.paid_count !== 0 || remote.short_url !== checkoutUrl ||
        !hostedLink.test(checkoutUrl)) {
      await db.update(razorpayCheckoutAttempts).set({ checkoutUrl: null }).where(and(
        eq(razorpayCheckoutAttempts.userId, userId), eq(razorpayCheckoutAttempts.attemptId, reserved.id),
        eq(razorpayCheckoutAttempts.subscriptionId, subscriptionId),
      ));
      return { status: "review_required" } as const;
    }
    const [eligible] = await db.select({ expiresAt: razorpayCheckoutAttempts.expiresAt })
      .from(razorpayCheckoutAttempts)
      .innerJoin(users, eq(users.id, razorpayCheckoutAttempts.userId))
      .innerJoin(razorpaySubscriptions, eq(razorpaySubscriptions.subscriptionId, razorpayCheckoutAttempts.subscriptionId))
      .where(and(
        eq(users.id, userId), eq(users.isPlatformAdmin, true), eq(users.role, plan.role),
        eq(razorpayCheckoutAttempts.attemptId, reserved.id), eq(razorpayCheckoutAttempts.checkoutUrl, checkoutUrl),
        sql`${razorpayCheckoutAttempts.expiresAt} > clock_timestamp()`,
        eq(razorpaySubscriptions.userId, userId), eq(razorpaySubscriptions.subscriptionId, subscriptionId),
        eq(razorpaySubscriptions.mode, "test"), eq(razorpaySubscriptions.role, plan.role),
        eq(razorpaySubscriptions.planId, plan.id), eq(razorpaySubscriptions.tier, tier),
        eq(razorpaySubscriptions.amountPaise, plan.amountPaise), isNull(razorpaySubscriptions.cancelledAt),
        isNull(razorpaySubscriptions.verifiedPaymentId), isNull(razorpaySubscriptions.verifiedPeriodEnd),
      ));
    if (!eligible) return { status: "review_required" } as const;
    return { status: "ready", checkoutUrl, subscriptionId, expiresAt: eligible.expiresAt } as const;
  }
  if (reserved.status !== "reserved") return reserved;

  const created = await request("https://api.razorpay.com/v1/subscriptions", {
    method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ plan_id: plan.id, quantity: 1, total_count: cycleCount, customer_notify: false,
      expire_by: expiresAt.getTime() / 1000, notes: { adhikaar_attempt: attemptId } }),
  });
  if (!created.ok) return { status: "review_required" } as const;
  const subscription = await created.json() as ProviderSubscription | null;
  const checkoutUrl = subscription?.short_url;
  if (!subscription || typeof subscription.id !== "string" || !/^sub_[A-Za-z0-9]{1,96}$/.test(subscription.id) ||
      !matchesAttempt(subscription, plan.id, attemptId) || subscription.status !== "created" || subscription.paid_count !== 0 ||
      typeof checkoutUrl !== "string" || !hostedLink.test(checkoutUrl)) {
    return { status: "review_required" } as const;
  }
  const subscriptionId = subscription.id;
  await db.transaction(async tx => {
    const [locked] = await tx.select({ id: razorpayCheckoutAttempts.attemptId, bound: razorpayCheckoutAttempts.subscriptionId }).from(razorpayCheckoutAttempts)
      .where(and(eq(razorpayCheckoutAttempts.userId, userId), eq(razorpayCheckoutAttempts.attemptId, attemptId))).for("update");
    if (!locked || locked.bound) throw new Error("Sandbox checkout reservation missing or already bound");
    await tx.insert(razorpaySubscriptions).values({ subscriptionId, userId, mode: "test", role: plan.role, tier, planId: plan.id, amountPaise: plan.amountPaise });
    await tx.update(razorpayCheckoutAttempts).set({ checkoutUrl, subscriptionId }).where(eq(razorpayCheckoutAttempts.userId, userId));
  });
  return { status: "ready", checkoutUrl, subscriptionId, expiresAt } as const;
}

/** Recover a lost create response by reading the exact test subscription.
 * Never create another subscription, restore a hosted link, or grant access here.
 */
export async function recoverSandboxCheckout(userId: number, subscriptionId: string, env: NodeJS.ProcessEnv, request: typeof fetch = fetch) {
  const plans = sandboxCheckoutPlans(env);
  if (!plans || !/^sub_[A-Za-z0-9]{1,96}$/.test(subscriptionId)) return "unavailable";
  const [account] = await db.select({ role: users.role, admin: users.isPlatformAdmin }).from(users).where(eq(users.id, userId));
  if (!account?.admin) return "forbidden";
  const [attempt] = await db.select().from(razorpayCheckoutAttempts).where(eq(razorpayCheckoutAttempts.userId, userId));
  if (!attempt) return "review_required";
  if (attempt.subscriptionId) return attempt.subscriptionId === subscriptionId ? "linked" : "review_required";
  const plan = plans.find(p => p.role === account.role && p.tier === attempt.tier && p.id === attempt.planId && p.amountPaise === attempt.amountPaise);
  if (!plan) return "review_required";
  const headers = { Authorization: "Basic " + Buffer.from(env.RAZORPAY_KEY_ID!.trim() + ":" + env.RAZORPAY_KEY_SECRET!.trim()).toString("base64") };
  const response = await request("https://api.razorpay.com/v1/subscriptions/" + subscriptionId, {
    method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return "review_required";
  const remote = await response.json() as ProviderSubscription | null;
  if (!remote || remote.id !== subscriptionId || !matchesAttempt(remote, plan.id, attempt.attemptId)) {
    return "review_required";
  }
  return db.transaction(async tx => {
    const [owner] = await tx.select({ role: users.role, admin: users.isPlatformAdmin }).from(users)
      .where(eq(users.id, userId)).for("update");
    if (!owner?.admin || owner.role !== plan.role) return "forbidden";
    const [current] = await tx.select().from(razorpayCheckoutAttempts)
      .where(eq(razorpayCheckoutAttempts.userId, userId)).for("update");
    if (!current || current.attemptId !== attempt.attemptId || current.planId !== plan.id ||
        current.tier !== plan.tier || current.amountPaise !== plan.amountPaise) return "review_required";
    if (current.subscriptionId) return current.subscriptionId === subscriptionId ? "linked" : "review_required";
    const [linked] = await tx.insert(razorpaySubscriptions).values({
      subscriptionId, userId, mode: "test", role: plan.role, tier: plan.tier, planId: plan.id, amountPaise: plan.amountPaise,
    }).onConflictDoNothing().returning({ id: razorpaySubscriptions.subscriptionId });
    if (!linked) return "review_required";
    await tx.update(razorpayCheckoutAttempts).set({ checkoutUrl: null, subscriptionId })
      .where(eq(razorpayCheckoutAttempts.attemptId, current.attemptId));
    return "linked";
  });
}

export async function sandboxCheckoutStatus(userId: number) {
  const [attempt] = await db.select({
    attemptId: razorpayCheckoutAttempts.attemptId,
    // Expose link availability only. The hosted URL stays out of the plan cache.
    linkAvailable: sql<boolean>`(${razorpayCheckoutAttempts.checkoutUrl} is not null
      and ${razorpayCheckoutAttempts.expiresAt} > clock_timestamp()
      and ${razorpaySubscriptions.subscriptionId} is not null
      and ${razorpaySubscriptions.cancelledAt} is null
      and ${razorpaySubscriptions.verifiedPaymentId} is null
      and ${razorpaySubscriptions.verifiedPeriodEnd} is null)`,
    tier: razorpayCheckoutAttempts.tier,
    amountPaise: razorpayCheckoutAttempts.amountPaise,
    subscriptionId: razorpayCheckoutAttempts.subscriptionId,
    expiresAt: razorpayCheckoutAttempts.expiresAt,
    verifiedPeriodEnd: razorpaySubscriptions.verifiedPeriodEnd,
    reconciledAt: razorpaySubscriptions.reconciledAt,
  }).from(razorpayCheckoutAttempts).leftJoin(razorpaySubscriptions, and(
    eq(razorpaySubscriptions.subscriptionId, razorpayCheckoutAttempts.subscriptionId),
    eq(razorpaySubscriptions.userId, userId), eq(razorpaySubscriptions.mode, "test"),
  )).where(eq(razorpayCheckoutAttempts.userId, userId));
  return attempt ?? null;
}

/** Sandbox cancellation has no effect on actual paid access. Confirm remote terminal state before releasing the checkout slot. */
export async function cancelSandboxCheckout(userId: number, subscriptionId: string, env: NodeJS.ProcessEnv, request: typeof fetch = fetch) {
  if (!env.RAZORPAY_KEY_ID?.trim().startsWith("rzp_test_") || !env.RAZORPAY_KEY_SECRET?.trim() ||
      !/^sub_[A-Za-z0-9]{1,96}$/.test(subscriptionId)) return "unavailable";
  const [account] = await db.select({ admin: users.isPlatformAdmin }).from(users).where(eq(users.id, userId));
  if (!account?.admin) return "forbidden";
  const [binding] = await db.select().from(razorpaySubscriptions).where(and(
    eq(razorpaySubscriptions.subscriptionId, subscriptionId), eq(razorpaySubscriptions.userId, userId), eq(razorpaySubscriptions.mode, "test"),
  ));
  if (!binding) return "not_found";
  if (binding.cancelledAt) return "cancelled";
  const headers = { Authorization: "Basic " + Buffer.from(env.RAZORPAY_KEY_ID.trim() + ":" + env.RAZORPAY_KEY_SECRET.trim()).toString("base64"), "Content-Type": "application/json" };
  const url = "https://api.razorpay.com/v1/subscriptions/" + subscriptionId;
  const valid = (value: unknown) => {
    const item = value as { id?: unknown; entity?: unknown; plan_id?: unknown; status?: unknown } | null;
    return item?.entity === "subscription" && item.id === subscriptionId && item.plan_id === binding.planId && typeof item.status === "string" ? item.status : null;
  };
  const response = await request(url, { headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) return "review_required";
  let status = valid(await response.json());
  if (!status) return "review_required";
  const terminal = ["cancelled", "completed", "expired"];
  if (!terminal.includes(status)) {
    const cancelled = await request(url + "/cancel", { method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(20_000), body: JSON.stringify({ cancel_at_cycle_end: false }) });
    if (!cancelled.ok) return "review_required";
    status = valid(await cancelled.json());
  }
  if (!status || !terminal.includes(status)) return "review_required";
  await db.transaction(async tx => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    await tx.update(razorpaySubscriptions).set({ cancelledAt: sql`coalesce(${razorpaySubscriptions.cancelledAt}, clock_timestamp())` }).where(and(
      eq(razorpaySubscriptions.subscriptionId, subscriptionId), eq(razorpaySubscriptions.userId, userId), eq(razorpaySubscriptions.mode, "test"),
    ));
    await tx.delete(razorpayCheckoutAttempts).where(and(eq(razorpayCheckoutAttempts.userId, userId), eq(razorpayCheckoutAttempts.subscriptionId, subscriptionId)));
  });
  return "cancelled";
}
