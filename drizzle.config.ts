import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/server/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://essensplaner:essensplaner@localhost:5432/essensplaner",
  },
  strict: true,
  verbose: true,
});
