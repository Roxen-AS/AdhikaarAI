import { defineConfig } from "drizzle-kit";

const databaseUrl = process.env.DATABASE_URL;

export default defineConfig({
  schema: "./src/schema/*.ts",
  dialect: "postgresql",
  out: "./migrations",
  ...(databaseUrl ? { dbCredentials: { url: databaseUrl } } : {}),
});
