import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/server/db";
import {
  householdMembers,
  recipeIngredientLines,
  recipeSteps,
  recipeTags,
  recipes,
  tags,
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
  /** Anzeigeformen der Rezept-Tags, alphabetisch (M3). */
  tags: string[];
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

/** Ein Rezept-Tag: Anzeigeform und normalisierte Vergleichsform. */
type NormalizedTag = { name: string; normalized: string };

/** Trimmen, vergleichen lowercased, Duplikate nach Normalform entfernen. */
function normalizeTagNames(names: string[]): NormalizedTag[] {
  const seen = new Set<string>();
  const out: NormalizedTag[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (name === "") continue;
    const normalized = name.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({ name, normalized });
  }
  return out;
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Sucht bzw. legt Tags im Haushalt an und aktualisiert die Zuordnungen des
 * Rezepts – immer innerhalb der übergebenen Transaktion.
 *
 * Gleichzeitige Anlaufversuche fangen wir mit ON CONFLICT ab (danach erneut
 * lesen); fremde Haushalte werden nie berührt. Nicht mehr verwendete Tags
 * bestehen weiter (kein Aufräumen).
 */
async function syncRecipeTags(
  tx: Transaction,
  householdId: string,
  recipeId: string,
  names: string[],
): Promise<void> {
  const wanted = normalizeTagNames(names);

  const existingRows = await tx
    .select({ tagId: recipeTags.tagId, normalizedName: tags.normalizedName })
    .from(recipeTags)
    .innerJoin(tags, eq(recipeTags.tagId, tags.id))
    .where(eq(recipeTags.recipeId, recipeId));
  const existingByNormalized = new Map(
    existingRows.map((row) => [row.normalizedName, row.tagId]),
  );

  const keepTagIds = new Set<string>();
  for (const tag of wanted) {
    let tagId: string | null =
      existingByNormalized.get(tag.normalized) ?? null;

    if (tagId === null) {
      const found = await tx
        .select({ id: tags.id })
        .from(tags)
        .where(
          and(
            eq(tags.householdId, householdId),
            eq(tags.normalizedName, tag.normalized),
          ),
        )
        .limit(1);
      tagId = found[0]?.id ?? null;
    }

    if (tagId === null) {
      const inserted = await tx
        .insert(tags)
        .values({
          householdId,
          name: tag.name,
          normalizedName: tag.normalized,
        })
        .onConflictDoNothing({
          target: [tags.householdId, tags.normalizedName],
        })
        .returning({ id: tags.id });
      if (inserted[0]) {
        tagId = inserted[0].id;
      } else {
        // Gleichzeitiger Anlageversuch: Gewinner-Row erneut lesen.
        const again = await tx
          .select({ id: tags.id })
          .from(tags)
          .where(
            and(
              eq(tags.householdId, householdId),
              eq(tags.normalizedName, tag.normalized),
            ),
          )
          .limit(1);
        tagId = again[0]?.id ?? null;
      }
    }

    if (tagId === null) continue;
    keepTagIds.add(tagId);
    await tx
      .insert(recipeTags)
      .values({ recipeId, tagId })
      .onConflictDoNothing();
  }

  const removable = existingRows
    .filter((row) => !keepTagIds.has(row.tagId))
    .map((row) => row.tagId);
  if (removable.length > 0) {
    await tx
      .delete(recipeTags)
      .where(
        and(
          eq(recipeTags.recipeId, recipeId),
          inArray(recipeTags.tagId, removable),
        ),
      );
  }
}

/** Anzeigeformen der Tags mehrerer Rezepte in EINER Abfrage, sortiert. */
async function tagsForRecipes(
  db: Database,
  recipeIds: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (recipeIds.length === 0) return map;
  const rows = await db
    .select({ recipeId: recipeTags.recipeId, name: tags.name })
    .from(recipeTags)
    .innerJoin(tags, eq(recipeTags.tagId, tags.id))
    .where(inArray(recipeTags.recipeId, recipeIds))
    .orderBy(tags.name);
  for (const row of rows) {
    const list = map.get(row.recipeId) ?? [];
    list.push(row.name);
    map.set(row.recipeId, list);
  }
  return map;
}

/** Alle Tags des (Haushalts-)Benutzers als Vorschläge, sortiert. */
export async function listTagsForUser(userId: string): Promise<string[]> {
  const db = getDb();
  const householdIds = await householdIdsForUser(db, userId);
  if (householdIds.length === 0) return [];
  const rows = await db
    .select({ name: tags.name })
    .from(tags)
    .where(inArray(tags.householdId, householdIds))
    .orderBy(tags.normalizedName);
  return rows.map((row) => row.name);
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

  const tagsMap = await tagsForRecipes(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({ ...row, tags: tagsMap.get(row.id) ?? [] }));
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

  const tagsMap = await tagsForRecipes(db, [recipeId]);
  return {
    ...recipe,
    ingredientLines: lines,
    steps,
    tags: tagsMap.get(recipeId) ?? [],
  };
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

    await syncRecipeTags(tx, householdId, recipe.id, input.tags ?? []);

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
      .returning({ id: recipes.id, householdId: recipes.householdId });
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

    await syncRecipeTags(tx, rows[0].householdId, recipeId, input.tags ?? []);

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
