import { randomUUID } from "node:crypto";
import { and, asc, between, count, eq, inArray, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db";
import {
  mealPlanEntries,
  recipeIngredientLines,
  recipes,
  shoppingListItems,
  shoppingLists,
} from "@/server/db/schema";
import { householdIdsForUser } from "@/server/recipes/service";
import {
  aggregateShoppingItems,
  type PlanLine,
  type ShoppingItemSource,
} from "@/lib/shopping/generate";
import type {
  ManualShoppingItemInput,
  ShoppingItemUpdateInput,
} from "@/lib/validation/shopping";

/**
 * M4 AP7: Shopping-Service.
 *
 * - Generierung transaktional (Liste + Posten entstehen atomar),
 *  - Plan und Zutatenzeilen in EINER Abfrage (Join, kein N+1),
 *  - Snapshots bleiben stabil: Rezept- oder Planänderungen wirken NICHT
 *    auf bereits erzeugte Listen; erst „Neu berechnen“ ersetzt generierte
 *    Posten (Häkchen weg), manuelle Posten bleiben,
 *  - fremde Haushalte: einheitlich „nicht gefunden“.
 */

export type ShoppingListSummary = {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  generatedAt: Date;
  itemCount: number;
  checkedCount: number;
};

export type ShoppingListItemView = {
  id: string;
  kind: "generated" | "manual";
  displayName: string;
  rawText: string | null;
  quantity: string | null;
  unit: string | null;
  category: string;
  position: number;
  checked: boolean;
  checkedAt: Date | null;
  source: ShoppingItemSource[] | null;
};

export type ShoppingListView = {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  generatedAt: Date;
  /** Nur-Lese-Share-Token (null = kein Share aktiv). */
  shareToken: string | null;
  items: ShoppingListItemView[];
};

function toItemView(row: typeof shoppingListItems.$inferSelect): ShoppingListItemView {
  return {
    id: row.id,
    kind: row.kind,
    displayName: row.displayName,
    rawText: row.rawText,
    quantity: row.quantity,
    unit: row.unit,
    category: row.category,
    position: row.position,
    checked: row.checked,
    checkedAt: row.checkedAt,
    source: row.source,
  };
}

async function householdIdForUser(
  db: Database,
  userId: string,
): Promise<string | null> {
  const ids = await householdIdsForUser(db, userId);
  return ids[0] ?? null;
}

/**
 * Rohtext einer Zutatenzeile: vorhandenen Originaltext verwenden, sonst
 * aus den strukturierten Feldern rekonstruieren (API-Rezepte speichern
 * mitunter nur quantity/unit/ingredientName, `rawText` ist dann leer).
 */
function lineToRawText(row: {
  lineRawText: string | null;
  lineQuantity: string | null;
  lineUnit: string | null;
  lineName: string | null;
  linePreparation: string | null;
}): string {
  const raw = row.lineRawText?.trim();
  if (raw) return raw;
  const name = row.lineName?.trim();
  if (!name) return "";
  const head = [row.lineQuantity, row.lineUnit, name]
    .filter((part): part is string => Boolean(part && String(part).trim()))
    .join(" ");
  const preparation = row.linePreparation?.trim();
  return preparation ? `${head}, ${preparation}` : head;
}

/**
 * Planzeilen des Zeitraums in EINER Abfrage: Einträge × Zutatenzeilen
 * (leftJoin, Rezepte ohne Zeilen bleiben mit leerer Liste bestehen),
 * danach in JS pro Eintrag gruppiert – kein N+1.
 */
async function loadPlanLines(
  db: Database,
  householdId: string,
  from: string,
  to: string,
): Promise<PlanLine[]> {
  const rows = await db
    .select({
      entryId: mealPlanEntries.id,
      date: mealPlanEntries.date,
      servings: mealPlanEntries.servings,
      includeInShopping: mealPlanEntries.includeInShopping,
      recipeId: recipes.id,
      recipeTitle: recipes.title,
      defaultServings: recipes.defaultServings,
      lineRawText: recipeIngredientLines.rawText,
      lineQuantity: recipeIngredientLines.quantity,
      lineUnit: recipeIngredientLines.unit,
      lineName: recipeIngredientLines.ingredientName,
      linePreparation: recipeIngredientLines.preparation,
      linePosition: recipeIngredientLines.position,
    })
    .from(mealPlanEntries)
    .innerJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
    .leftJoin(
      recipeIngredientLines,
      eq(recipeIngredientLines.recipeId, recipes.id),
    )
    .where(
      and(
        eq(mealPlanEntries.householdId, householdId),
        between(mealPlanEntries.date, from, to),
      ),
    )
    .orderBy(asc(mealPlanEntries.date), asc(recipeIngredientLines.position));

  const byEntry = new Map<
    string,
    PlanLine & { rawLines: string[] }
  >();

  for (const row of rows) {
    let entry = byEntry.get(row.entryId);
    if (!entry) {
      entry = {
        entryId: row.entryId,
        date: row.date,
        servings: row.servings,
        includeInShopping: row.includeInShopping,
        recipe: {
          id: row.recipeId,
          title: row.recipeTitle,
          defaultServings: row.defaultServings,
          ingredientRawLines: [],
        },
        rawLines: [],
      };
      byEntry.set(row.entryId, entry);
    }
    const raw = lineToRawText(row);
    if (raw) entry.rawLines.push(raw);
  }

  return [...byEntry.values()].map((entry) => ({
    ...entry,
    recipe: { ...entry.recipe, ingredientRawLines: entry.rawLines },
  }));
}

function itemValues(
  shoppingListId: string,
  items: ReturnType<typeof aggregateShoppingItems>,
) {
  return items.map((item) => ({
    id: randomUUID(),
    shoppingListId,
    kind: "generated" as const,
    displayName: item.displayName,
    rawText: item.rawText,
    quantity: item.quantity,
    unit: item.unit,
    category: item.category,
    position: item.position,
    aggregationKey: item.aggregationKey,
    checked: false,
    checkedAt: null,
    source: item.sources,
  }));
}

/** Neue Einkaufsliste aus dem Plan erzeugen (transaktional). */
export async function generateShoppingList(
  userId: string,
  input: { from: string; to: string; title?: string },
): Promise<ShoppingListView | null> {
  const db = getDb();
  const householdId = await householdIdForUser(db, userId);
  if (!householdId) return null;

  const lines = await loadPlanLines(db, householdId, input.from, input.to);
  const aggregated = aggregateShoppingItems(lines);
  const listId = randomUUID();

  await db.transaction(async (tx) => {
    await tx.insert(shoppingLists).values({
      id: listId,
      householdId,
      title: input.title ?? `Einkaufsliste ${input.from} – ${input.to}`,
      startDate: input.from,
      endDate: input.to,
      createdBy: userId,
      generatedAt: new Date(),
    });
    if (aggregated.length > 0) {
      await tx
        .insert(shoppingListItems)
        .values(itemValues(listId, aggregated));
    }
  });

  return await getShoppingList(userId, listId);
}

/**
 * „Neu berechnen“: generierte Posten (inkl. Häkchen) werden ersetzt,
 * manuelle Posten bleiben erhalten. Transaktional.
 */
export async function regenerateShoppingList(
  userId: string,
  listId: string,
): Promise<ShoppingListView | null> {
  const db = getDb();
  const list = await getListRow(db, userId, listId);
  if (!list) return null;

  const lines = await loadPlanLines(
    db,
    list.householdId,
    list.startDate,
    list.endDate,
  );
  const aggregated = aggregateShoppingItems(lines);

  await db.transaction(async (tx) => {
    await tx
      .delete(shoppingListItems)
      .where(
        and(
          eq(shoppingListItems.shoppingListId, listId),
          eq(shoppingListItems.kind, "generated"),
        ),
      );
    if (aggregated.length > 0) {
      await tx
        .insert(shoppingListItems)
        .values(itemValues(listId, aggregated));
    }
    await tx
      .update(shoppingLists)
      .set({ generatedAt: new Date() })
      .where(eq(shoppingLists.id, listId));
  });

  return await getShoppingList(userId, listId);
}

async function getListRow(db: Database, userId: string, listId: string) {
  const householdId = await householdIdForUser(db, userId);
  if (!householdId) return null;
  const rows = await db
    .select()
    .from(shoppingLists)
    .where(
      and(
        eq(shoppingLists.id, listId),
        eq(shoppingLists.householdId, householdId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Detail inklusive Posten (Position, Fortschritt, Herkunft). */
export async function getShoppingList(
  userId: string,
  listId: string,
): Promise<ShoppingListView | null> {
  const db = getDb();
  const list = await getListRow(db, userId, listId);
  if (!list) return null;

  const itemRows = await db
    .select()
    .from(shoppingListItems)
    .where(eq(shoppingListItems.shoppingListId, listId))
    .orderBy(asc(shoppingListItems.position));

  return {
    id: list.id,
    title: list.title,
    startDate: list.startDate,
    endDate: list.endDate,
    generatedAt: list.generatedAt,
    shareToken: list.shareToken,
    items: itemRows.map(toItemView),
  };
}

/** Alle Listen des Haushalts inkl. Fortschritt (2 Abfragen, kein N+1). */
export async function listShoppingLists(
  userId: string,
): Promise<ShoppingListSummary[]> {
  const db = getDb();
  const householdId = await householdIdForUser(db, userId);
  if (!householdId) return [];

  const lists = await db
    .select()
    .from(shoppingLists)
    .where(eq(shoppingLists.householdId, householdId))
    .orderBy(asc(shoppingLists.startDate));

  if (lists.length === 0) return [];

  const stats = await db
    .select({
      listId: shoppingListItems.shoppingListId,
      total: count(),
      checked: sql<number>`sum(case when ${shoppingListItems.checked} then 1 else 0 end)`,
    })
    .from(shoppingListItems)
    .where(
      inArray(
        shoppingListItems.shoppingListId,
        lists.map((list) => list.id),
      ),
    )
    .groupBy(shoppingListItems.shoppingListId);

  const statsByList = new Map(stats.map((row) => [row.listId, row]));

  return lists.map((list) => {
    const stat = statsByList.get(list.id);
    return {
      id: list.id,
      title: list.title,
      startDate: list.startDate,
      endDate: list.endDate,
      generatedAt: list.generatedAt,
      itemCount: stat?.total ?? 0,
      checkedCount: Number(stat?.checked ?? 0),
    };
  });
}

/** Manuellen Posten anfügen (bleibt beim Neuberechnen erhalten). */
export async function addManualItem(
  userId: string,
  listId: string,
  input: ManualShoppingItemInput,
): Promise<ShoppingListItemView | null> {
  const db = getDb();
  const list = await getListRow(db, userId, listId);
  if (!list) return null;

  const [maxRow] = await db
    .select({
      maxPosition: sql<number>`coalesce(max(${shoppingListItems.position}), 0)`,
    })
    .from(shoppingListItems)
    .where(eq(shoppingListItems.shoppingListId, listId));

  const [inserted] = await db
    .insert(shoppingListItems)
    .values({
      id: randomUUID(),
      shoppingListId: listId,
      kind: "manual",
      displayName: input.displayName,
      rawText: null,
      quantity: input.quantity ?? null,
      unit: input.unit ?? null,
      category: input.category ?? "Sonstiges",
      position: Number(maxRow?.maxPosition ?? 0) + 1,
      aggregationKey: null,
      checked: false,
      checkedAt: null,
      source: null,
    })
    .returning();

  return toItemView(inserted);
}

/** Posten ändern: Abhaken, Kategorie korrigieren, Name/Menge anpassen. */
export async function updateItem(
  userId: string,
  listId: string,
  itemId: string,
  input: ShoppingItemUpdateInput,
): Promise<ShoppingListItemView | null> {
  const db = getDb();
  const list = await getListRow(db, userId, listId);
  if (!list) return null;

  const patch: Partial<typeof shoppingListItems.$inferInsert> = {};
  if (input.checked !== undefined) {
    patch.checked = input.checked;
    patch.checkedAt = input.checked ? new Date() : null;
  }
  if (input.category !== undefined) patch.category = input.category;
  if (input.displayName !== undefined) patch.displayName = input.displayName;
  if (input.quantity !== undefined) patch.quantity = input.quantity;
  if (input.unit !== undefined) patch.unit = input.unit;

  const rows = await db
    .update(shoppingListItems)
    .set(patch)
    .where(
      and(
        eq(shoppingListItems.id, itemId),
        eq(shoppingListItems.shoppingListId, listId),
      ),
    )
    .returning();

  const row = rows[0];
  if (!row) return null;
  return toItemView(row);
}

/** Posten löschen (generiert und manuell). */
export async function deleteItem(
  userId: string,
  listId: string,
  itemId: string,
): Promise<boolean> {
  const db = getDb();
  const list = await getListRow(db, userId, listId);
  if (!list) return false;

  const rows = await db
    .delete(shoppingListItems)
    .where(
      and(
        eq(shoppingListItems.id, itemId),
        eq(shoppingListItems.shoppingListId, listId),
      ),
    )
    .returning({ id: shoppingListItems.id });
  return rows.length > 0;
}

/**
 * Share-Link aktivieren/deaktivieren (Nur-Lese-Zugang, AP9).
 * Der Token ist ein64-Zeichen-hex-String; null deaktiviert den Share.
 */
export async function setShareEnabled(
  userId: string,
  listId: string,
  enabled: boolean,
): Promise<{ shareToken: string | null } | null> {
  const db = getDb();
  const list = await getListRow(db, userId, listId);
  if (!list) return null;

  const shareToken = enabled
    ? randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "")
    : null;

  await db
    .update(shoppingLists)
    .set({ shareToken })
    .where(eq(shoppingLists.id, listId));

  return { shareToken };
}

/** Öffentliche Nur-Lese-Ansicht über den Share-Token (keine Session). */
export async function getSharedShoppingList(
  token: string,
): Promise<ShoppingListView | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;

  const db = getDb();
  const rows = await db
    .select()
    .from(shoppingLists)
    .where(eq(shoppingLists.shareToken, token))
    .limit(1);
  const list = rows[0];
  if (!list) return null;

  const itemRows = await db
    .select()
    .from(shoppingListItems)
    .where(eq(shoppingListItems.shoppingListId, list.id))
    .orderBy(asc(shoppingListItems.position));

  return {
    id: list.id,
    title: list.title,
    startDate: list.startDate,
    endDate: list.endDate,
    generatedAt: list.generatedAt,
    shareToken: list.shareToken,
    items: itemRows.map(toItemView),
  };
}
