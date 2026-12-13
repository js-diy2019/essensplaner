#!/usr/bin/env node
/**
 * One-shot database migration runner used by the `migrate` container in
 * production (docker/docker-compose.prod.yml) and available locally via
 * `pnpm db:migrate` (which uses drizzle-kit).
 *
 * Uses drizzle-orm's programmatic migrator so the production image only needs
 * runtime dependencies (drizzle-orm, pg) and the generated SQL in ./drizzle.
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const { DATABASE_URL } = process.env;
if (!DATABASE_URL) {
  console.error("[migrate] DATABASE_URL is not set");
  process.exit(1);
}

const client = new pg.Client({ connectionString: DATABASE_URL });
try {
  await client.connect();
  const db = drizzle(client);
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("[migrate] migrations applied successfully");
} catch (err) {
  console.error("[migrate] failed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await client.end();
}
