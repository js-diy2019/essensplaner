import { getPool } from "@/server/db";

/** Alle fachdaten leeren (Reihenfolge beachten – FKs). */
export async function truncateAll(): Promise<void> {
  const pool = getPool();
  await pool.query(
    "TRUNCATE TABLE shopping_list_items, shopping_lists, meal_plan_entries, recipe_ingredient_lines, recipe_steps, recipe_tags, recipe_favorites, recipes, tags, household_members, households, users RESTART IDENTITY CASCADE",
  );
}

/** Verbindungen schließen, damit Vitest beenden kann. */
export async function closeDb(): Promise<void> {
  await getPool().end();
}
