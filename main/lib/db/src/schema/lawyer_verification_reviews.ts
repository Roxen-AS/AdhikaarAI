import { index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { users } from "./users";

export const lawyerVerificationReviews = pgTable("lawyer_verification_reviews", {
  id: serial("id").primaryKey(),
  lawyerUserId: integer("lawyer_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reviewerUserId: integer("reviewer_user_id").references(() => users.id, { onDelete: "set null" }),
  previousStatus: text("previous_status").notNull(),
  newStatus: text("new_status").notNull(),
  note: text("note"),
  evidenceType: text("evidence_type"),
  evidenceReference: text("evidence_reference"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("lawyer_verification_reviews_lawyer_date_idx").on(table.lawyerUserId, table.createdAt),
  index("lawyer_verification_reviews_reviewer_date_idx").on(table.reviewerUserId, table.createdAt),
]);
