import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

/**
 * Singleton pg Pool + drizzle client. Reused across hot reloads in development.
 * DATABASE_URL is read lazily so tests can point the app at TEST_DATABASE_URL
 * before the first query (see tests/setup).
 */
const globalForDb = globalThis as unknown as {
  __pgPool?: Pool;
  __db?: ReturnType<typeof createDb>;
};

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }
  return new Pool({
    connectionString,
    max: 10,
    // Fail fast instead of hanging forever on a dead database.
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
}

function createDb() {
  return drizzle(createPool(), { schema });
}

export function getPool(): Pool {
  if (!globalForDb.__pgPool) {
    globalForDb.__pgPool = createPool();
  }
  return globalForDb.__pgPool;
}

export function getDb() {
  if (!globalForDb.__db) {
    globalForDb.__db = createDb();
  }
  return globalForDb.__db;
}

export type Database = ReturnType<typeof getDb>;
export { schema };
