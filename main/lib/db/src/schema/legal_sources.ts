import { index, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users";

export const legalSources = pgTable("legal_sources", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  citation: text("citation").notNull(),
  officialUrl: text("official_url").notNull(),
  jurisdiction: text("jurisdiction").notNull().default("India"),
  sourceAsOf: text("source_as_of"),
  contentSha256: text("content_sha256").notNull(),
  status: text("status").notNull().default("draft"),
  reviewedBy: integer("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedContentSha256: text("reviewed_content_sha256"),
  reviewNote: text("review_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  uniqueSourceVersion: uniqueIndex("legal_sources_url_hash_idx").on(table.officialUrl, table.contentSha256),
}));

export const legalSourceChunks = pgTable("legal_source_chunks", {
  id: serial("id").primaryKey(),
  sourceId: integer("source_id")
    .notNull()
    .references(() => legalSources.id, { onDelete: "cascade" }),
  ordinal: integer("ordinal").notNull(),
  section: text("section"),
  heading: text("heading").notNull().default(""),
  content: text("content").notNull(),
}, (table) => ({
  uniqueSourceOrdinal: uniqueIndex("legal_source_chunks_source_ordinal_idx").on(table.sourceId, table.ordinal),
  contentSearch: index("legal_source_chunks_content_search_idx").using(
    "gin",
    sql`to_tsvector('simple', coalesce(${table.heading}, '') || ' ' || coalesce(${table.section}, '') || ' ' || ${table.content})`,
  ),
}));

export const legalSourceReviews = pgTable("legal_source_reviews", {
  id: serial("id").primaryKey(),
  sourceId: integer("source_id")
    .notNull()
    .references(() => legalSources.id),
  reviewerUserId: integer("reviewer_user_id").references(() => users.id, { onDelete: "set null" }),
  previousStatus: text("previous_status").notNull(),
  newStatus: text("new_status").notNull(),
  reviewedContentSha256: text("reviewed_content_sha256").notNull(),
  reviewNote: text("review_note").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  sourceHistory: index("legal_source_reviews_source_created_idx").on(table.sourceId, table.createdAt),
}));
