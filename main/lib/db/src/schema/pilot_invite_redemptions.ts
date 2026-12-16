import { pgTable, varchar } from "drizzle-orm/pg-core";

export const pilotInviteRedemptions = pgTable("pilot_invite_redemptions", {
  codeHash: varchar("code_hash", { length: 64 }).primaryKey(),
});
