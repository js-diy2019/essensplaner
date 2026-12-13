import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

/**
 * Playwright-Global-Setup:
 * - erzwingt TEST_DATABASE_URL (niemals Entwicklungs-/Produktions-DB)
 * - wendet die Migrationen auf der Testdatenbank an
 * - leert die Testdatenbank für einen unabhängigen, wiederholbaren Lauf
 */
export default async function globalSetup(): Promise<void> {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL ist nicht gesetzt – E2E-Tests laufen nur gegen die Testdatenbank.",
    );
  }

  const client = new pg.Client({ connectionString: testUrl });
  await client.connect();
  try {
    const db = drizzle(client);
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "../../drizzle"),
    });
    await client.query(
      "TRUNCATE TABLE recipe_ingredient_lines, recipe_steps, recipes, household_members, households, users RESTART IDENTITY CASCADE",
    );
  } finally {
    await client.end();
  }
}
