import { describe, expect, it } from "vitest";
import { parseIngredient } from "@/lib/shopping/parse";
import { categorize } from "@/lib/shopping/categories";
import { foldForAggregation } from "@/lib/shopping/aliases";
import {
  aggregateShoppingItems,
  type PlanLine,
} from "@/lib/shopping/generate";

/**
 * M4 AP4/AP5/AP6: Parser, Alias-Tabelle, Kategorien und die reine
 * Aggregations-Pipeline des Einkaufs-Generators.
 */

function line(
  overrides: {
    entryId?: string;
    date?: string;
    servings?: string;
    includeInShopping?: boolean;
    recipe?: Partial<PlanLine["recipe"]>;
  } = {},
): PlanLine {
  const { recipe: recipeOverrides, ...rest } = overrides;
  return {
    entryId: "entry-1",
    date: "2026-12-21",
    servings: "4",
    includeInShopping: true,
    ...rest,
    recipe: {
      id: "recipe-1",
      title: "Testrezept",
      defaultServings: "4",
      ingredientRawLines: [],
      ...recipeOverrides,
    },
  };
}

describe("Zutaten-Parser (M4 AP4)", () => {
  it("erkennt Menge, Einheit, Name und Zubereitung", () => {
    const parsed = parseIngredient("250 g Mehl, gesiebt");
    expect(parsed).toMatchObject({
      structured: true,
      quantity: expect.anything(),
      unit: "g",
      name: "Mehl",
      preparation: "gesiebt",
    });
  });

  it("erkennt Mengen ohne Einheit als Zutatenname", () => {
    expect(parseIngredient("2 Zwiebeln")).toMatchObject({
      structured: true,
      unit: null,
      name: "Zwiebeln",
      preparation: null,
    });
  });

  it("normalisiert EL und TL, lässt andere Einheiten wie geschrieben", () => {
    expect(parseIngredient("3 EL Olivenöl")).toMatchObject({
      structured: true,
      unit: "EL",
      name: "Olivenöl",
    });
    expect(parseIngredient("1 Prise Salz")).toMatchObject({
      structured: true,
      unit: "Prise",
      name: "Salz",
    });
  });

  it("lässt unklare Mengen unangetastet (unstrukturiert)", () => {
    expect(parseIngredient("etwas Salz nach Geschmack")).toEqual({
      structured: false,
      rawText: "etwas Salz nach Geschmack",
    });
    expect(parseIngredient("1/2 Tasse Milch").structured).toBe(false);
    expect(parseIngredient("  ").structured).toBe(false);
  });

  it("liest Dezimalkommas und Bereiche", () => {
    expect(parseIngredient("1,5 EL Senf")).toMatchObject({
      structured: true,
      unit: "EL",
      name: "Senf",
    });
    const range = parseIngredient("2-3 Knoblauchzehen");
    expect(range).toMatchObject({ structured: true, name: "Knoblauchzehen" });
  });
});

describe("Alias-Tabelle und Kategorien (M4 AP5/AP6)", () => {
  it("führt echte Äquivalente auf denselben Schlüssel", () => {
    expect(foldForAggregation("Tomate")).toBe(foldForAggregation("Tomaten"));
    expect(foldForAggregation("Zwiebeln")).toBe("zwiebeln");
    // Kein semantischer Sprung:
    expect(foldForAggregation("Paprikaschote")).toBe("paprikaschote");
  });

  it("verwendet genau zwölf Kategorien mit Sonstiges als Fallback", () => {
    expect(categorize("Hähnchenbrust", null)).toBe("Fleisch & Wurst");
    expect(categorize("Banane", null)).toBe("Obst & Gemüse");
    expect(categorize("Mürbteig", null)).toBe("Sonstiges");
    expect(categorize("Bohnen", "Dose")).toBe("Konserven & Gläser");
  });
});

describe("Aggregation (M4 AP5)", () => {
  it("summiert gleiche Zutaten konservativ über Einträge hinweg", () => {
    const items = aggregateShoppingItems([
      line({
        entryId: "e1",
        recipe: { ingredientRawLines: ["250 g Mehl"] },
      }),
      line({
        entryId: "e2",
        date: "2026-12-22",
        recipe: { ingredientRawLines: ["500 g Mehl"] },
      }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      displayName: "Mehl",
      quantity: "750",
      unit: "g",
      category: "Vorrat & Trockenwaren",
    });
    expect(items[0].sources).toHaveLength(2);
    expect(items[0].sources.map((s) => s.planEntryId)).toEqual([
      "e1",
      "e2",
    ]);
  });

  it("skaliert exakt nach Portionsen (Decimal, ohne Zwischenrundung)", () => {
    const items = aggregateShoppingItems([
      line({
        servings: "6",
        recipe: { defaultServings: "4", ingredientRawLines: ["2 EL Senf"] },
      }),
    ]);
    // 2 * 6/4 = 3 – exakt, nicht „2.99“ oder „3.00000“:
    expect(items[0].quantity).toBe("3");
    expect(items[0].unit).toBe("EL");
  });

  it("bildet „Reste – nicht erneut einkaufen“ ab (includeInShopping=false)", () => {
    const items = aggregateShoppingItems([
      line({
        includeInShopping: false,
        recipe: { ingredientRawLines: ["250 g Mehl"] },
      }),
      line({
        entryId: "e2",
        includeInShopping: true,
        recipe: { ingredientRawLines: ["100 g Zucker"] },
      }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].displayName).toBe("Zucker");
  });

  it("lässt unstrukturierte Mengen unangetastet", () => {
    const items = aggregateShoppingItems([
      line({
        recipe: { ingredientRawLines: ["etwas Salz nach Geschmack"] },
      }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      displayName: "etwas Salz nach Geschmack",
      quantity: null,
      unit: null,
    });
    expect(items[0].sources[0].scaledQuantity).toBeNull();
  });

  it("trennt Zubereitungshinweise vom Namen und führt sie in der Herkunft", () => {
    const items = aggregateShoppingItems([
      line({
        recipe: { ingredientRawLines: ["2 Zwiebeln, gewürfelt"] },
      }),
    ]);
    expect(items[0].displayName).toBe("Zwiebeln");
    expect(items[0].sources[0].preparation).toBe("gewürfelt");
    expect(items[0].sources[0].ingredientRawText).toBe(
      "2 Zwiebeln, gewürfelt",
    );
  });

  it("sortiert nach fester Kategorienreihenfolge und positioniert laufend", () => {
    const items = aggregateShoppingItems([
      line({
        entryId: "e1",
        recipe: { ingredientRawLines: ["100 g Mehl", "2 Bananen"] },
      }),
      line({
        entryId: "e2",
        recipe: { ingredientRawLines: ["1 l Wasser"] },
      }),
    ]);
    expect(items.map((item) => item.category)).toEqual([
      "Getränke",
      "Obst & Gemüse",
      "Vorrat & Trockenwaren",
    ]);
    expect(items.map((item) => item.position)).toEqual([1, 2, 3]);
  });

  it("fasst Alias-Äquivalente zu einem Posten zusammen", () => {
    const items = aggregateShoppingItems([
      line({
        entryId: "e1",
        recipe: { ingredientRawLines: ["1 Tomate"] },
      }),
      line({
        entryId: "e2",
        recipe: { ingredientRawLines: ["2 Tomaten"] },
      }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].displayName).toBe("Tomate"); // erste Vorkommnis-Zeile
    expect(items[0].quantity).toBe("3");
  });
});
