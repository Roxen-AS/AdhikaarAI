import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { users } from "./users";

// Provider identifiers and agreed pricing are bound to the authenticated local account.
// Test and live subscriptions have distinct modes so a sandbox payment cannot grant paid access.
export const razorpaySubscriptions = pgTable("razorpay_subscriptions", {
  subscriptionId: text("subscription_id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  mode: text("mode", { enum: ["test", "live"] }).notNull(),
  role: text("role", { enum: ["citizen", "lawyer"] }).notNull(),
  tier: text("tier", { enum: ["pro", "max"] }).notNull(),
  planId: text("plan_id").notNull(),
  amountPaise: integer("amount_paise").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("razorpay_subscriptions_user_idx").on(table.userId),
  check("razorpay_subscriptions_mode_check", sql`${table.mode} in ('test', 'live')`),
  check("razorpay_subscriptions_role_check", sql`${table.role} in ('citizen', 'lawyer')`),
  check("razorpay_subscriptions_tier_check", sql`${table.tier} in ('pro', 'max')`),
  check("razorpay_subscriptions_amount_check", sql`${table.amountPaise} > 0`),
]);
