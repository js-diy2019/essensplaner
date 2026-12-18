import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/server/db";
import {
  householdMembers,
  recipeIngredientLines,
  recipeSteps,
  recipes,
} from "@/server/db/schema";
import type { RecipeInput } from "@/lib/validation/recipe";
import type { Database } from "@/server/db";

/**
 * Datenzugriffsschicht für Rezepte. Jede Funktion prüft die Berechtigung
 * serverseitig über die Haushaltsmitgliedschaft des anfragenden Benutzers.
 * Nicht vorhandene und nicht erlaubte Rezepte werden einheitlich als
 * "nicht gefunden" behandelt (null), nie als "verboten".
 */

export type RecipeListItem = {
  id: string;
  title: string;
  description: string | null;
  defaultServings: string;
  servingsLabel: string;
  createdAt: Date;
  updatedAt: Date;
};

export type RecipeDetails = RecipeListItem & {
  householdId: string;
  createdBy: string;
  sourceUrl: string | null;
  sourceName: string | null;
  ingredientLines: Array<{
    id: string;
    position: number;
    rawText: string | null;
    quantity: string | null;
    unit: string | null;
    ingredientName: string;
    preparation: string | null;
    isOptional: boolean;
  }>;
  steps: Array<{ id: string; position: number; text: string }>;
};

/** Alle Haushalts-IDs, denen der Benutzer angehört. */
async function householdIdsForUser(db: Database, userId: string) {
  const rows = await db
    .select({ householdId: householdMembers.householdId })
    .from(householdMembers)
    .where(eq(householdMembers.userId, userId));
  return rows.map((r) => r.householdId);
}

/**
 * Haushalt für das Anlegen neuer Rezepte: der erste (in M1 einzige)
 * Haushalt des Benutzers.
 */
async function primaryHouseholdId(db: Database, userId: string) {
  const rows = await db
    .select({ householdId: householdMembers.householdId })
    .from(householdMembers)
    .where(eq(householdMembers.userId, userId))
    .orderBy(householdMembers.createdAt)
    .limit(1);
  return rows[0]?.householdId ?? null;
}

export async function listRecipes(
  userId: string,
): Promise<RecipeListItem[]> {
  const db = getDb();
  const householdIds = await householdIdsForUser(db, userId);
  if (householdIds.length === 0) return [];

  const rows = await db
    .select({
      id: recipes.id,
      title: recipes.title,
      description: recipes.description,
      defaultServings: recipes.defaultServings,
      servingsLabel: recipes.servingsLabel,
      createdAt: recipes.createdAt,
      updatedAt: recipes.updatedAt,
    })
    .from(recipes)
    .where(inArray(recipes.householdId, householdIds))
    .orderBy(desc(recipes.updatedAt));

  return rows;
}

/** Ein Rezept mit Zutaten und Schritten – oder null (fehlend/verboten). */
export async function getRecipe(
  userId: string,
  recipeId: string,
): Promise<RecipeDetails | null> {
  const db = getDb();
  const householdIds = await householdIdsForUser(db, userId);
  if (householdIds.length === 0) return null;

  const rows = await db
    .select()
    .from(recipes)
    .where(
      and(eq(recipes.id, recipeId), inArray(recipes.householdId, householdIds)),
    )
    .limit(1);
  const recipe = rows[0];
  if (!recipe) return null;

  const [lines, steps] = await Promise.all([
    db
      .select()
      .from(recipeIngredientLines)
      .where(eq(recipeIngredientLines.recipeId, recipeId))
      .orderBy(recipeIngredientLines.position),
    db
      .select()
      .from(recipeSteps)
      .where(eq(recipeSteps.recipeId, recipeId))
      .orderBy(recipeSteps.position),
  ]);

  return { ...recipe, ingredientLines: lines, steps };
}

/**
 * Rezept inklusive Zutaten und Schritten in EINER Transaktion anlegen.
 * Gehört automatisch zum aktuellen Haushalt des Benutzers.
 */
export async function createRecipe(
  userId: string,
  input: RecipeInput,
): Promise<RecipeDetails | null> {
  const db = getDb();
  const householdId = await primaryHouseholdId(db, userId);
  if (!householdId) return null;

  const recipeId = await db.transaction(async (tx) => {
    const [recipe] = await tx
      .insert(recipes)
      .values({
        householdId,
        createdBy: userId,
        title: input.title,
        description: input.description,
        defaultServings: input.defaultServings,
        servingsLabel: input.servingsLabel,
        sourceUrl: input.sourceUrl,
        sourceName: input.sourceName,
      })
      .returning({ id: recipes.id });
    if (!recipe) throw new Error("recipe insert failed");

    if (input.ingredientLines.length > 0) {
      await tx.insert(recipeIngredientLines).values(
        input.ingredientLines.map((line, index) => ({
          recipeId: recipe.id,
          position: index,
          rawText: line.rawText ?? null,
          quantity: line.quantity ?? null,
          unit: line.unit ?? null,
          ingredientName: line.ingredientName,
          preparation: line.preparation ?? null,
          isOptional: line.isOptional,
        })),
      );
    }

    if (input.steps.length > 0) {
      await tx.insert(recipeSteps).values(
        input.steps.map((step, index) => ({
          recipeId: recipe.id,
          position: index,
          text: step.text,
        })),
      );
    }

    return recipe.id;
  });

  return getRecipe(userId, recipeId);
}

/**
 * Rezept vollständig bearbeiten: Rezeptfelder, Zutaten und Schritte werden
 * in EINER Transaktion ersetzt; die Reihenfolge ergibt sich aus dem Array-
 * Index. Liefert null, wenn das Rezept nicht existiert oder nicht erlaubt ist.
 */
export async function updateRecipe(
  userId: string,
  recipeId: string,
  input: RecipeInput,
): Promise<RecipeDetails | null> {
  const db = getDb();
  const householdIds = await householdIdsForUser(db, userId);
  if (householdIds.length === 0) return null;

  const updated = await db.transaction(async (tx) => {
    const rows = await tx
      .update(recipes)
      .set({
        title: input.title,
        description: input.description,
        defaultServings: input.defaultServings,
        servingsLabel: input.servingsLabel,
        sourceUrl: input.sourceUrl,
        sourceName: input.sourceName,
        updatedAt: new Date(),
      })
      .where(
        and(eq(recipes.id, recipeId), inArray(recipes.householdId, householdIds)),
      )
      .returning({ id: recipes.id });
    if (rows.length === 0) return null;

    await tx
      .delete(recipeIngredientLines)
      .where(eq(recipeIngredientLines.recipeId, recipeId));
    await tx.delete(recipeSteps).where(eq(recipeSteps.recipeId, recipeId));

    if (input.ingredientLines.length > 0) {
      await tx.insert(recipeIngredientLines).values(
        input.ingredientLines.map((line, index) => ({
          recipeId,
          position: index,
          rawText: line.rawText ?? null,
          quantity: line.quantity ?? null,
          unit: line.unit ?? null,
          ingredientName: line.ingredientName,
          preparation: line.preparation ?? null,
          isOptional: line.isOptional,
        })),
      );
    }
    if (input.steps.length > 0) {
      await tx.insert(recipeSteps).values(
        input.steps.map((step, index) => ({
          recipeId,
          position: index,
          text: step.text,
        })),
      );
    }

    return rows[0].id;
  });

  if (!updated) return null;
  return getRecipe(userId, recipeId);
}

/** Rezept löschen (Zutaten und Schritte folgen über Cascade). */
export async function deleteRecipe(
  userId: string,
  recipeId: string,
): Promise<boolean> {
  const db = getDb();
  const householdIds = await householdIdsForUser(db, userId);
  if (householdIds.length === 0) return false;

  const rows = await db
    .delete(recipes)
    .where(
      and(eq(recipes.id, recipeId), inArray(recipes.householdId, householdIds)),
    )
    .returning({ id: recipes.id });
  return rows.length > 0;
}
