import { index, integer, pgTable, serial, timestamp, varchar } from "drizzle-orm/pg-core";
import { users } from "./users";

/** Signup-time record of the exact Terms and Privacy Notice versions shown to a user. */
export const userLegalAcceptances = pgTable("user_legal_acceptances", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  documentType: varchar("document_type", { length: 32 }).notNull(),
  documentVersion: varchar("document_version", { length: 40 }).notNull(),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("user_legal_acceptances_user_date_idx").on(table.userId, table.acknowledgedAt),
]);
