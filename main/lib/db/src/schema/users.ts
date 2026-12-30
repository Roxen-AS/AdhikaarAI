import { boolean, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  role: text("role").notNull().default("citizen"),
  emailVerified: boolean("email_verified").notNull().default(true),
  isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
  subscriptionPlan: text("subscription_plan").notNull().default("free"),
  subscriptionStatus: text("subscription_status").notNull().default("free"),
  subscriptionEndsAt: timestamp("subscription_ends_at", { withTimezone: true }),
  identityVerificationStatus: text("identity_verification_status").notNull().default("unverified"),
  identityVerifiedAt: timestamp("identity_verified_at", { withTimezone: true }),
  identityProviderRef: text("identity_provider_ref"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertUserSchema = createInsertSchema(users).omit({ id: true, createdAt: true });
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
