import Decimal from "decimal.js";
import { categorize, categoryOrder } from "./categories";
import { foldForAggregation } from "./aliases";
import { parseIngredient } from "./parse";

/**
 * M4 AP4/AP5: Reines Fachmodul der Einkaufs-Generator-Pipeline.
 * Kein React, kein HTTP, keine Datenbank – nur Eingaben (Planzeilen mit
 * Rezeptdaten) und Ausgabe (aggregierte Einkaufsposten mit Herkunft).
 *
 * Regeln:
 *  - nur Einträge mit includeInShopping („Reste“ bleiben außen vor),
 *  - strukturierte Zutaten werden exakt roh skaliert (Decimal, keine
 *    Format-String-Zwischenrundung) und über denselben Schlüssel summiert,
 *  - unstrukturierte Mengen bleiben unangetastet (eigener Posten, keine
 *    Summierung, keine Skalierung),
 *  - Zubereitungshinweise werden getrennt geführt, nicht in den Namen
 *    gezogen,
 *  - Kategorie + feste Reihenfolge über die Zwölfertabelle (AP6).
 */

export type PlanLine = {
  entryId: string;
  date: string;
  servings: string;
  includeInShopping: boolean;
  recipe: {
    id: string;
    title: string;
    defaultServings: string;
    ingredientRawLines: string[];
  };
};

export type ShoppingItemSource = {
  recipeId: string;
  recipeTitle: string;
  ingredientRawText: string;
  scaledQuantity: string | null;
  ingredientName: string | null;
  preparation: string | null;
  planEntryId: string;
  planDate: string;
};

export type AggregatedShoppingItem = {
  kind: "generated";
  displayName: string;
  rawText: string;
  /** Dezimal-Summe als DB-String („.“), null bei unstrukturierten Mengen. */
  quantity: string | null;
  unit: string | null;
  category: string;
  order: number;
  position: number;
  aggregationKey: string;
  sources: ShoppingItemSource[];
};

/** Dezimal robust als DB-String ohne Exponenten und Endnullen. */
function decimalToString(value: Decimal): string {
  const fixed = value.toDecimalPlaces(3).toFixed();
  if (!fixed.includes(".")) return fixed;
  return fixed.replace(/0+$/, "").replace(/\.$/, "");
}

function scaleFactor(defaultServings: string, targetServings: string): Decimal {
  const base = new Decimal(defaultServings || "0");
  if (!base.isFinite() || base.lte(0)) return new Decimal(1);
  const target = new Decimal(targetServings || "0");
  if (!target.isFinite() || target.lte(0)) return new Decimal(0);
  return target.div(base);
}

/**
 * Planzeilen in sortierte Einkaufsposten überführen.
 * Reihenfolge: feste Kategorienfolge, danach alphabetisch nach Anzeigename.
 */
export function aggregateShoppingItems(
  lines: PlanLine[],
): AggregatedShoppingItem[] {
  type Bucket = {
    key: string;
    displayName: string;
    rawText: string;
    quantity: Decimal | null;
    unit: string | null;
    category: string;
    sources: ShoppingItemSource[];
  };

  const buckets = new Map<string, Bucket>();

  const addSource = (
    bucket: Bucket,
    source: ShoppingItemSource,
    scaled: Decimal | null,
  ) => {
    bucket.sources.push(source);
    if (scaled !== null && bucket.quantity !== null) {
      bucket.quantity = bucket.quantity.plus(scaled);
    }
  };

  for (const line of lines) {
    if (!line.includeInShopping) continue;
    const factor = scaleFactor(
      line.recipe.defaultServings,
      line.servings,
    );

    for (const rawText of line.recipe.ingredientRawLines) {
      const parsed = parseIngredient(rawText);
      const sourceBase = {
        recipeId: line.recipe.id,
        recipeTitle: line.recipe.title,
        ingredientRawText: rawText,
        planEntryId: line.entryId,
        planDate: line.date,
      };

      if (!parsed.structured) {
        const key = `raw:${foldForAggregation(parsed.rawText)}`;
        const existing = buckets.get(key);
        if (existing) {
          addSource(
            existing,
            { ...sourceBase, scaledQuantity: null, ingredientName: null, preparation: null },
            null,
          );
          continue;
        }
        buckets.set(key, {
          key,
          displayName: parsed.rawText,
          rawText: parsed.rawText,
          quantity: null,
          unit: null,
          category: categorize(parsed.rawText, null),
          sources: [
            {
              ...sourceBase,
              scaledQuantity: null,
              ingredientName: null,
              preparation: null,
            },
          ],
        });
        continue;
      }

      const scaled = parsed.quantity.mul(factor);
      const category = categorize(parsed.name, parsed.unit);
      const key = [
        foldForAggregation(parsed.name),
        (parsed.unit ?? "").toLowerCase(),
        foldForAggregation(category),
      ].join("|");

      const source: ShoppingItemSource = {
        ...sourceBase,
        scaledQuantity: decimalToString(scaled),
        ingredientName: parsed.name,
        preparation: parsed.preparation,
      };

      const existing = buckets.get(key);
      if (existing) {
        addSource(existing, source, scaled);
        continue;
      }
      buckets.set(key, {
        key,
        displayName: parsed.name,
        rawText,
        quantity: scaled,
        unit: parsed.unit,
        category,
        sources: [source],
      });
    }
  }

  const sorted = [...buckets.values()].sort((a, b) => {
    const byCategory = categoryOrder(a.category) - categoryOrder(b.category);
    if (byCategory !== 0) return byCategory;
    return a.displayName.localeCompare(b.displayName, "de");
  });

  return sorted.map((bucket, index) => ({
    kind: "generated" as const,
    displayName: bucket.displayName,
    rawText: bucket.rawText,
    quantity: bucket.quantity ? decimalToString(bucket.quantity) : null,
    unit: bucket.unit,
    category: bucket.category,
    order: categoryOrder(bucket.category),
    position: index + 1,
    aggregationKey: bucket.key,
    sources: bucket.sources,
  }));
}
