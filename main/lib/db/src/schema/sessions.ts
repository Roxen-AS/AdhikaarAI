import { sql } from "drizzle-orm";
import { index, json, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

// Schema required by connect-pg-simple. Defining it in Drizzle avoids relying on
// a package-relative table.sql file that is not present in the bundled API build.
export const sessions = pgTable("sessions", {
  sid: varchar("sid").primaryKey().notNull(),
  sess: json("sess").notNull(),
  expire: timestamp("expire", { precision: 6 }).notNull(),
}, (table) => [
  index("IDX_sessions_expire").on(table.expire),
  index("sessions_user_id_idx").on(sql`(${table.sess} ->> 'userId')`),
]);
