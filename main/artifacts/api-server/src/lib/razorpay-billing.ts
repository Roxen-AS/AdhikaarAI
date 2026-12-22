import { createHmac, timingSafeEqual } from "node:crypto";

const roles = ["citizen", "lawyer"] as const;
const paidTiers = ["pro", "max"] as const;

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
    const amountText = env[prefix + "_AMOUNT_PAISE"]?.trim() ?? "";
    const amountPaise = Number(amountText);
    if (!/^plan_[A-Za-z0-9]+$/.test(id) || !/^\d+$/.test(amountText) ||
        !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new Error("Set a valid provider plan ID and integer INR amount in paise for " + role + " " + tier + ".");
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
