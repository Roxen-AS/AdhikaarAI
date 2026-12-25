import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { db, razorpayCheckoutAttempts, razorpaySubscriptions, razorpayWebhookEvents } from "@workspace/db";
import { fetchRazorpayPaidPeriod } from "./razorpay-billing";
import { logger } from "./logger";

const intervalMs = 30_000;
const leaseMs = 120_000;
const retryMs = 5 * 60_000;
const refreshMs = 6 * 60 * 60_000;

/** Process one due sandbox subscription, with a fenced lease across app instances. */
export async function reconcileNextRazorpaySubscription(env: NodeJS.ProcessEnv, request: typeof fetch = fetch): Promise<boolean> {
  if (env.RAZORPAY_RECONCILIATION_ENABLED !== "true" || !env.RAZORPAY_KEY_ID?.startsWith("rzp_test_") || !env.RAZORPAY_KEY_SECRET) return false;
  const token = randomUUID();
  const claimed = await db.transaction(async tx => {
    const [subscription] = await tx.select().from(razorpaySubscriptions)
      .where(and(eq(razorpaySubscriptions.mode, "test"), lte(razorpaySubscriptions.reconcileAfter, sql`clock_timestamp()`)))
      .orderBy(asc(razorpaySubscriptions.reconcileAfter)).limit(1).for("update", { skipLocked: true });
    if (!subscription) return null;
    await tx.update(razorpaySubscriptions).set({ reconcileToken: token, reconcileAfter: sql`clock_timestamp() + ${leaseMs} * interval '1 millisecond'` })
      .where(eq(razorpaySubscriptions.subscriptionId, subscription.subscriptionId));
    const events = await tx.select({ id: razorpayWebhookEvents.eventId }).from(razorpayWebhookEvents)
      .where(and(eq(razorpayWebhookEvents.subscriptionId, subscription.subscriptionId), isNull(razorpayWebhookEvents.processedAt)))
      .orderBy(asc(razorpayWebhookEvents.receivedAt)).limit(100);
    return { subscription, events };
  });
  if (!claimed) return false;
  const { subscription, events } = claimed;
  const binding = and(eq(razorpaySubscriptions.subscriptionId, subscription.subscriptionId), eq(razorpaySubscriptions.reconcileToken, token), eq(razorpaySubscriptions.mode, "test"));
  try {
    const period = await fetchRazorpayPaidPeriod({ role: subscription.role, tier: subscription.tier, id: subscription.planId, amountPaise: subscription.amountPaise }, subscription.subscriptionId, env, request);
    await db.transaction(async tx => {
      // An expired claim that has been replaced must never overwrite a newer provider lookup.
      const [locked] = await tx.select({ id: razorpaySubscriptions.subscriptionId }).from(razorpaySubscriptions).where(binding).for("update");
      if (!locked) return;
      if (events.length) {
        await tx.update(razorpayWebhookEvents).set({ processedAt: sql`clock_timestamp()` })
          .where(and(inArray(razorpayWebhookEvents.eventId, events.map(event => event.id)), isNull(razorpayWebhookEvents.processedAt)));
      }
      const [pending] = await tx.select({ id: razorpayWebhookEvents.eventId }).from(razorpayWebhookEvents)
        .where(and(eq(razorpayWebhookEvents.subscriptionId, subscription.subscriptionId), isNull(razorpayWebhookEvents.processedAt))).limit(1);
      // Retire the hosted URL permanently on the first confirmed payment.
      // Reversals can clear the period later but cannot reopen authorization.
      if (period) {
        await tx.update(razorpayCheckoutAttempts).set({ checkoutUrl: null }).where(and(
          eq(razorpayCheckoutAttempts.userId, subscription.userId),
          eq(razorpayCheckoutAttempts.subscriptionId, subscription.subscriptionId),
        ));
      }
      // Preserve verified evidence only while the provider confirms an unrefunded period.
      // In sandbox mode the app never writes users.subscriptionPlan or other live entitlements.
      await tx.update(razorpaySubscriptions).set({
        verifiedInvoiceId: period?.invoiceId ?? null,
        verifiedPaymentId: period?.paymentId ?? null,
        verifiedPeriodStart: period?.startsAt ?? null,
        verifiedPeriodEnd: period?.endsAt ?? null,
        reconciledAt: sql`clock_timestamp()`,
        reconcileAfter: sql`clock_timestamp() + ${pending ? 0 : refreshMs} * interval '1 millisecond'`,
        reconcileToken: null,
      }).where(binding);
    });
  } catch (err) {
    // Keep prior evidence on transport failures; pending events are retried after a bounded delay.
    await db.update(razorpaySubscriptions).set({ reconcileToken: null, reconcileAfter: sql`clock_timestamp() + ${retryMs} * interval '1 millisecond'` }).where(binding);
    logger.warn({ err }, "Razorpay sandbox reconciliation failed; retry scheduled");
  }
  return true;
}

export function startRazorpayReconciliation(): void {
  if (process.env.RAZORPAY_RECONCILIATION_ENABLED !== "true") return;
  if (!process.env.RAZORPAY_KEY_ID?.startsWith("rzp_test_") || !process.env.RAZORPAY_KEY_SECRET) {
    logger.warn("Razorpay reconciliation requires test-mode credentials");
    return;
  }
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      await reconcileNextRazorpaySubscription(process.env);
    } catch (err) {
      logger.warn({ err }, "Razorpay reconciliation could not access queue");
    } finally {
      running = false;
    }
  }
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  timer.unref();
}
