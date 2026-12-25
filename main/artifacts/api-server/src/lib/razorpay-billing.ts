import { createHmac, timingSafeEqual } from "node:crypto";
export const monthlyPlanPricesPaise = {
  free: 0,
  pro: 49_900,
  max: 79_900,
  ultra: 99_900,
} as const;

export type PlanTier = keyof typeof monthlyPlanPricesPaise;

const roles = ["citizen", "lawyer"] as const;
const paidTiers = ["pro", "max", "ultra"] as const;

export interface RazorpayPlan {
  role: typeof roles[number];
  tier: typeof paidTiers[number];
  id: string;
  amountPaise: number;
}

/** The operator defines prices and provider plan IDs; no checkout input may override these. */
export function readRazorpayPlans(env: NodeJS.ProcessEnv): RazorpayPlan[] {
  const plans = roles.flatMap(role => paidTiers.map(tier => {
    const prefix = "RAZORPAY_" + role.toUpperCase() + "_" + tier.toUpperCase();
    const id = env[prefix + "_PLAN_ID"]?.trim() ?? "";
    const amountText = env[prefix + "_AMOUNT_PAISE"]?.trim();
    const amountPaise = monthlyPlanPricesPaise[tier];
    if (!/^plan_[A-Za-z0-9]+$/.test(id) ||
        (amountText !== undefined && amountText !== String(amountPaise))) {
      throw new Error("Set a valid provider plan ID and use the approved INR price for " + role + " " + tier + ".");
    }
    return { role, tier, id, amountPaise };
  }));
  if (new Set(plans.map(plan => plan.id)).size !== plans.length) {
    throw new Error("Each paid tier requires a distinct Razorpay plan ID.");
  }
  return plans;
}

export function matchesRazorpayPlan(plan: RazorpayPlan, response: unknown): boolean {
  if (!response || typeof response !== "object") return false;
  const remote = response as { id?: unknown; entity?: unknown; period?: unknown; interval?: unknown; item?: { currency?: unknown; amount?: unknown } };
  return remote.id === plan.id && remote.entity === "plan" && remote.period === "monthly" &&
    remote.interval === 1 && remote.item?.currency === "INR" && remote.item?.amount === plan.amountPaise;
}

function validHmac(secret: string, content: Buffer | string, signature: string | undefined): boolean {
  if (!secret || !signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(content).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

/** Verify the original request bytes before attempting to parse a webhook. */
export function verifyRazorpayWebhook(secret: string, body: Buffer, signature: string | undefined): boolean {
  return validHmac(secret, body, signature);
}

/** Bind an authenticated checkout result to the provider subscription ID saved on the server. */
export function verifyRazorpayCheckout(secret: string, paymentId: string, storedSubscriptionId: string, signature: string | undefined): boolean {
  if (!/^pay_[A-Za-z0-9]+$/.test(paymentId) || !/^sub_[A-Za-z0-9]+$/.test(storedSubscriptionId)) return false;
  return validHmac(secret, paymentId + "|" + storedSubscriptionId, signature);
}

export interface RazorpayPaidPeriod {
  invoiceId: string;
  paymentId: string;
  startsAt: Date;
  endsAt: Date;
}

/** Require a paid monthly invoice tied to a captured, unrefunded payment. */
export function verifiedRazorpayPaidPeriod(
  plan: RazorpayPlan,
  subscriptionId: string,
  subscription: unknown,
  invoice: unknown,
  payment: unknown,
  now = new Date(),
): RazorpayPaidPeriod | null {
  if (!subscription || typeof subscription !== "object" || !invoice || typeof invoice !== "object" ||
      !payment || typeof payment !== "object") return null;
  const sub = subscription as Record<string, unknown>;
  const inv = invoice as Record<string, unknown>;
  const pay = payment as Record<string, unknown>;
  if (!/^sub_[A-Za-z0-9]+$/.test(subscriptionId) || sub.id !== subscriptionId || sub.entity !== "subscription" ||
      sub.plan_id !== plan.id || sub.quantity !== 1 || typeof sub.paid_count !== "number" ||
      !Number.isSafeInteger(sub.paid_count) || sub.paid_count < 1 ||
      typeof sub.status !== "string" || !["active", "pending", "halted", "paused", "cancelled", "completed"].includes(sub.status)) return null;

  if (typeof inv.id !== "string" || !/^inv_[A-Za-z0-9]+$/.test(inv.id) || inv.entity !== "invoice" ||
      inv.subscription_id !== subscriptionId || inv.status !== "paid" || inv.currency !== "INR" ||
      inv.amount !== plan.amountPaise || inv.amount_paid !== plan.amountPaise || inv.amount_due !== 0 ||
      typeof inv.payment_id !== "string" || !/^pay_[A-Za-z0-9]+$/.test(inv.payment_id)) return null;

  // Only ordinary one-unit plan invoices are supported. Add-ons, discounts and taxes that change
  // the amount require a separately approved pricing and reconciliation model.
  const items = inv.line_items;
  if (!Array.isArray(items) || items.length !== 1 || items[0]?.type !== "plan" ||
      items[0]?.quantity !== 1 || items[0]?.amount !== plan.amountPaise || items[0]?.currency !== "INR") return null;

  if (pay.id !== inv.payment_id || pay.entity !== "payment" || pay.invoice_id !== inv.id ||
      pay.status !== "captured" || pay.captured !== true || pay.currency !== "INR" ||
      pay.amount !== plan.amountPaise || pay.amount_refunded !== 0 || pay.refund_status !== null) return null;

  const start = inv.billing_start;
  const end = inv.billing_end;
  const paid = inv.paid_at;
  const seconds = now.getTime() / 1000;
  if (typeof start !== "number" || typeof end !== "number" || typeof paid !== "number" ||
      !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(paid) ||
      start <= 0 || paid <= 0 || paid > seconds || !Number.isFinite(seconds) ||
      start > seconds || end <= seconds || end - start < 27 * 86400 || end - start > 32 * 86400) return null;

  return { invoiceId: inv.id, paymentId: inv.payment_id, startsAt: new Date(start * 1000), endsAt: new Date(end * 1000) };
}

/** Read the provider's current records. The result is evidence for reconciliation, not an entitlement. */
export async function fetchRazorpayPaidPeriod(
  plan: RazorpayPlan,
  subscriptionId: string,
  env: NodeJS.ProcessEnv,
  request: typeof fetch = fetch,
  now = new Date(),
): Promise<RazorpayPaidPeriod | null> {
  const key = env.RAZORPAY_KEY_ID?.trim();
  const secret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!key?.startsWith("rzp_test_") || !secret) throw new Error("Razorpay test credentials are required.");
  if (!/^sub_[A-Za-z0-9]{1,96}$/.test(subscriptionId) || !/^plan_[A-Za-z0-9]{1,96}$/.test(plan.id)) {
    throw new Error("Invalid subscription or plan identifier.");
  }
  const headers = { Authorization: "Basic " + Buffer.from(key + ":" + secret).toString("base64") };
  const deadline = AbortSignal.timeout(60_000);
  async function get(path: string): Promise<unknown> {
    deadline.throwIfAborted();
    const response = await request("https://api.razorpay.com/v1/" + path, {
      headers, method: "GET", redirect: "error", signal: AbortSignal.any([deadline, AbortSignal.timeout(15_000)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Razorpay lookup returned HTTP " + response.status + ".");
    }
    return response.json();
  }

  if (!matchesRazorpayPlan(plan, await get("plans/" + plan.id))) {
    throw new Error("Razorpay plan does not match the configured monthly INR price.");
  }
  const subscription = await get("subscriptions/" + subscriptionId);
  const sub = subscription as Record<string, unknown> | null;
  if (!sub || sub.id !== subscriptionId || sub.plan_id !== plan.id || sub.entity !== "subscription" || sub.quantity !== 1) {
    throw new Error("Razorpay subscription does not match the configured plan.");
  }
  let verified: RazorpayPaidPeriod | null = null;
  const seconds = now.getTime() / 1000;
  for (let page = 0; page < 10; page++) {
    const response = await get("invoices?" + new URLSearchParams({ subscription_id: subscriptionId, count: "100", skip: String(page * 100) }));
    const collection = response as { entity?: unknown; items?: unknown } | null;
    if (collection?.entity !== "collection" || !Array.isArray(collection.items) || collection.items.length > 100) {
      throw new Error("Invalid Razorpay invoice collection.");
    }
    for (const invoice of collection.items) {
      if (!invoice || invoice.status !== "paid" || invoice.subscription_id !== subscriptionId ||
          typeof invoice.billing_start !== "number" || typeof invoice.billing_end !== "number" ||
          invoice.billing_start > seconds || invoice.billing_end <= seconds ||
          typeof invoice.payment_id !== "string" || !/^pay_[A-Za-z0-9]{1,96}$/.test(invoice.payment_id)) continue;
      const payment = await get("payments/" + invoice.payment_id);
      const period = verifiedRazorpayPaidPeriod(plan, subscriptionId, subscription, invoice, payment, now);
      if (period && (!verified || period.endsAt > verified.endsAt)) verified = period;
    }
    if (collection.items.length < 100) return verified;
  }
  throw new Error("Razorpay invoice lookup exceeded the supported history size.");
}
