import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { getDb } from "@/server/db";
import type { Database } from "@/server/db";
import { mealPlanEntries, recipes } from "@/server/db/schema";
import type { MealSlot } from "@/server/db/schema/meal-plan";
import { householdIdsForUser } from "@/server/recipes/service";
import type {
  CreateMealPlanEntryInput,
  UpdateMealPlanEntryInput,
} from "@/lib/validation/meal-plan";

/**
 * M4 AP2: Datenzugriff für den Wochenplan.
 *
 * Jede Abfrage ist haushaltsbezogen; fehlende/berechtigte Objekte werden
 * einheitlich als null behandelt (Routen antworten mit404). Rezeptdaten
 * werden immer mitgeliefert – die UI braucht keine N+1-Einzelaufrufe.
 */

export type PlannedRecipeRef = {
  id: string;
  title: string;
  defaultServings: string;
  servingsLabel: string;
};

export type MealPlanEntryDto = {
  id: string;
  date: string;
  slot: MealSlot;
  servings: string;
  includeInShopping: boolean;
  recipe: PlannedRecipeRef;
};

const entrySelect = {
  id: mealPlanEntries.id,
  date: mealPlanEntries.date,
  slot: mealPlanEntries.slot,
  servings: mealPlanEntries.servings,
  includeInShopping: mealPlanEntries.includeInShopping,
  recipeId: recipes.id,
  recipeTitle: recipes.title,
  recipeDefaultServings: recipes.defaultServings,
  recipeServingsLabel: recipes.servingsLabel,
};

type EntryRow = {
  id: string;
  date: string;
  slot: MealSlot;
  servings: string;
  includeInShopping: boolean;
  recipeId: string;
  recipeTitle: string;
  recipeDefaultServings: string;
  recipeServingsLabel: string;
};

function toDto(row: EntryRow): MealPlanEntryDto {
  return {
    id: row.id,
    date: row.date,
    slot: row.slot,
    servings: row.servings,
    includeInShopping: row.includeInShopping,
    recipe: {
      id: row.recipeId,
      title: row.recipeTitle,
      defaultServings: row.recipeDefaultServings,
      servingsLabel: row.recipeServingsLabel,
    },
  };
}

async function userCanAccess(
  db: Database,
  userId: string,
  householdId: string,
): Promise<boolean> {
  const ids = await householdIdsForUser(db, userId);
  return ids.includes(householdId);
}

/** Planeinträge eines Datumsbereichs (beide Grenzen inklusive). */
export async function listMealPlanEntries(
  userId: string,
  from: string,
  to: string,
): Promise<MealPlanEntryDto[]> {
  const db = getDb();
  const householdIds = await householdIdsForUser(db, userId);
  if (householdIds.length === 0) return [];

  const rows = await db
    .select(entrySelect)
    .from(mealPlanEntries)
    .innerJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
    .where(
      and(
        inArray(mealPlanEntries.householdId, householdIds),
        gte(mealPlanEntries.date, from),
        lte(mealPlanEntries.date, to),
      ),
    )
    .orderBy(mealPlanEntries.date, mealPlanEntries.createdAt);

  return rows.map(toDto);
}

/** Planeintrag anlegen; null wenn das Rezept nicht existiert/darf. */
export async function createMealPlanEntry(
  userId: string,
  input: CreateMealPlanEntryInput,
): Promise<MealPlanEntryDto | null> {
  const db = getDb();

  const recipeRows = await db
    .select({
      id: recipes.id,
      householdId: recipes.householdId,
      title: recipes.title,
      defaultServings: recipes.defaultServings,
      servingsLabel: recipes.servingsLabel,
    })
    .from(recipes)
    .where(eq(recipes.id, input.recipeId))
    .limit(1);
  const recipe = recipeRows[0];
  if (!recipe) return null;
  // Nur Rezepte des eigenen Haushalts sind planbar (sonst404, keine Daten).
  if (!(await userCanAccess(db, userId, recipe.householdId))) return null;

  const inserted = await db
    .insert(mealPlanEntries)
    .values({
      householdId: recipe.householdId,
      recipeId: recipe.id,
      date: input.date,
      slot: input.slot,
      servings: input.servings,
      includeInShopping: input.includeInShopping,
      createdBy: userId,
    })
    .returning({ id: mealPlanEntries.id });
  if (!inserted[0]) return null;

  return {
    id: inserted[0].id,
    date: input.date,
    slot: input.slot,
    servings: input.servings,
    includeInShopping: input.includeInShopping,
    recipe: {
      id: recipe.id,
      title: recipe.title,
      defaultServings: recipe.defaultServings,
      servingsLabel: recipe.servingsLabel,
    },
  };
}

/** Eintrag ändern/verschieben; null wenn nicht vorhanden/fremd (404). */
export async function updateMealPlanEntry(
  userId: string,
  entryId: string,
  patch: UpdateMealPlanEntryInput,
): Promise<MealPlanEntryDto | null> {
  const db = getDb();

  const existing = await db
    .select({ householdId: mealPlanEntries.householdId })
    .from(mealPlanEntries)
    .where(eq(mealPlanEntries.id, entryId))
    .limit(1);
  if (!existing[0]) return null;
  if (!(await userCanAccess(db, userId, existing[0].householdId))) return null;

  const sets: {
    date?: string;
    slot?: MealSlot;
    servings?: string;
    includeInShopping?: boolean;
    updatedAt: Date;
  } = { updatedAt: new Date() };
  if (patch.date !== undefined) sets.date = patch.date;
  if (patch.slot !== undefined) sets.slot = patch.slot;
  if (patch.servings !== undefined) sets.servings = patch.servings;
  if (patch.includeInShopping !== undefined) {
    sets.includeInShopping = patch.includeInShopping;
  }

  const rows = await db
    .update(mealPlanEntries)
    .set(sets)
    .where(eq(mealPlanEntries.id, entryId))
    .returning({ id: mealPlanEntries.id });
  if (!rows[0]) return null;

  const updated = await db
    .select(entrySelect)
    .from(mealPlanEntries)
    .innerJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
    .where(eq(mealPlanEntries.id, rows[0].id))
    .limit(1);
  return updated[0] ? toDto(updated[0]) : null;
}

/** Eintrag entfernen; false wenn nicht vorhanden/fremd (404). */
export async function deleteMealPlanEntry(
  userId: string,
  entryId: string,
): Promise<boolean> {
  const db = getDb();

  const existing = await db
    .select({ householdId: mealPlanEntries.householdId })
    .from(mealPlanEntries)
    .where(eq(mealPlanEntries.id, entryId))
    .limit(1);
  if (!existing[0]) return false;
  if (!(await userCanAccess(db, userId, existing[0].householdId))) return false;

  await db.delete(mealPlanEntries).where(eq(mealPlanEntries.id, entryId));
  return true;
}
