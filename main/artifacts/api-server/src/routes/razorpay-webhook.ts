import { Router, raw, type IRouter } from "express";
import { db, razorpaySubscriptions, razorpayWebhookEvents } from "@workspace/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { verifyRazorpayWebhook } from "../lib/razorpay-billing";

const razorpayWebhookPath = "/api/billing/razorpay/webhook";

const router: IRouter = Router();
const subscriptionEvents = new Set([
  "subscription.authenticated",
  "subscription.activated",
  "subscription.charged",
  "subscription.completed",
  "subscription.updated",
  "subscription.pending",
  "subscription.halted",
  "subscription.cancelled",
  "subscription.paused",
  "subscription.resumed",
]);

router.post(razorpayWebhookPath, raw({ type: "application/json", limit: "128kb", inflate: false }), async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (process.env.RAZORPAY_WEBHOOK_ENABLED !== "true" || !secret) {
    res.status(503).json({ error: "Payment notifications are unavailable." });
    return;
  }
  if (!Buffer.isBuffer(req.body) || !verifyRazorpayWebhook(secret, req.body, req.get("X-Razorpay-Signature"))) {
    res.status(401).json({ error: "Invalid webhook signature." });
    return;
  }

  const eventId = req.get("X-Razorpay-Event-Id");
  if (!eventId || !/^[A-Za-z0-9_-]{1,160}$/.test(eventId)) {
    res.status(400).json({ error: "Invalid event identifier." });
    return;
  }

  let event: unknown;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    res.status(400).json({ error: "Invalid webhook payload." });
    return;
  }
  const envelope = event as { entity?: unknown; event?: unknown; payload?: { subscription?: { entity?: { id?: unknown } }; payment?: { entity?: { id?: unknown } } } } | null;
  if (envelope?.entity !== "event" || typeof envelope.event !== "string") {
    res.status(400).json({ error: "Invalid webhook payload." });
    return;
  }
  if (!subscriptionEvents.has(envelope.event)) {
    res.sendStatus(204);
    return;
  }

  const subscriptionId = envelope.payload?.subscription?.entity?.id;
  const paymentId = envelope.payload?.payment?.entity?.id;
  if (typeof subscriptionId !== "string" || !/^sub_[A-Za-z0-9]{1,96}$/.test(subscriptionId) ||
      (paymentId !== undefined && (typeof paymentId !== "string" || !/^pay_[A-Za-z0-9]{1,96}$/.test(paymentId)))) {
    res.status(400).json({ error: "Invalid subscription notification." });
    return;
  }

  // Save only the identifiers needed for reconciliation. Never persist the payment payload.
  // The primary key makes repeated deliveries safe, including concurrent deliveries.
  await db.transaction(async tx => {
    // Lock the binding before inserting the event so reconciliation cannot miss a wake-up.
    await tx.select({ id: razorpaySubscriptions.subscriptionId }).from(razorpaySubscriptions)
      .where(eq(razorpaySubscriptions.subscriptionId, subscriptionId)).for("update");
    const [inserted] = await tx.insert(razorpayWebhookEvents).values({
      eventId,
      eventType: envelope.event as string,
      subscriptionId,
      paymentId: paymentId ?? null,
    }).onConflictDoNothing().returning({ id: razorpayWebhookEvents.eventId });
    if (inserted) {
      // Wake a scheduled lookup without interrupting an existing worker lease.
      await tx.update(razorpaySubscriptions).set({ reconcileAfter: sql`clock_timestamp()` }).where(and(
        eq(razorpaySubscriptions.subscriptionId, subscriptionId), eq(razorpaySubscriptions.mode, "test"),
        isNull(razorpaySubscriptions.reconcileToken),
      ));
    }
  });
  res.sendStatus(204);
});

export default router;
