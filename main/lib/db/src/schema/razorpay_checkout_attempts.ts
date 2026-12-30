import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { users } from "./users";

// One sandbox initiation per account. Keep ambiguous provider responses for operator review.
export const razorpayCheckoutAttempts = pgTable("razorpay_checkout_attempts", {
  userId: integer("user_id").primaryKey().references(() => users.id, { onDelete: "restrict" }),
  attemptId: text("attempt_id").notNull().unique(),
  planId: text("plan_id").notNull(),
  tier: text("tier", { enum: ["pro", "max", "ultra"] }).notNull(),
  amountPaise: integer("amount_paise").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  checkoutUrl: text("checkout_url"),
  subscriptionId: text("subscription_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
