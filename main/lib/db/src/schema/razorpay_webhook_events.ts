import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const razorpayWebhookEvents = pgTable("razorpay_webhook_events", {
  eventId: text("event_id").primaryKey(),
  eventType: text("event_type").notNull(),
  subscriptionId: text("subscription_id").notNull(),
  paymentId: text("payment_id"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
}, (table) => [
  index("razorpay_webhook_events_pending_idx").on(table.processedAt, table.receivedAt),
]);
