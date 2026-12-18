import { describe, expect, it } from "vitest";
import {
  normalizeExtracted,
  parseYield,
  stripHtml,
} from "@/server/import/normalize-recipe";
import type { ExtractedRecipe } from "@/server/import/types";

/**
 * Unit-Tests der Normalisierung (M2): HTML-Entfernung, Portionsangaben,
 * Warnungen mit Feldzuordnung, Schritt-Bereinigung.
 */

const sourceUrl = new URL("https://example.com/rezepte/apfelkuchen");

const baseRecipe = (): ExtractedRecipe => ({
  title: "Apfelkuchen",
  description: null,
  yield: "4 Portionen",
  ingredients: ["200 g Mehl"],
  steps: ["Teig rühren."],
});

describe("stripHtml", () => {
  it("entfernt Tags und dekodiert Entities", () => {
    expect(stripHtml("<strong>Apfel</strong> &amp; Birne")).toBe(
      "Apfel & Birne",
    );
    expect(stripHtml("<p>Zeile eins</p><p>Zeile zwei</p>")).toBe(
      "Zeile eins Zeile zwei",
    );
  });

  it("nimmt keine Script-Inhalte auf", () => {
    expect(stripHtml('Gut <script>alert("x")</script>gewürzt')).toBe(
      "Gut gewürzt",
    );
  });

  it("normalisiert überflüssige Leerzeichen", () => {
    expect(stripHtml("  viel    leer  \n\t Zeichen ")).toBe(
      "viel leer Zeichen",
    );
  });

  it("gibt leere Eingaben als leer zurück", () => {
    expect(stripHtml("")).toBe("");
    expect(stripHtml(null as unknown as string)).toBe("");
  });
});

describe("parseYield", () => {
  const recognized: Array<[string, string, string]> = [
    ["4", "4", "Portionen"],
    ["4 Portionen", "4", "Portionen"],
    ["für 4 Personen", "4", "Personen"],
    ["4 servings", "4", "Portionen"],
    ["12 Stück", "12", "Stück"],
    ["2,5 Portionen", "2.5", "Portionen"],
    ["ca. 6 Portionen", "6", "Portionen"],
  ];

  for (const [input, servings, label] of recognized) {
    it(`erkennt "${input}"`, () => {
      const result = parseYield(input);
      expect(result.servings).toBe(servings);
      expect(result.label).toBe(label);
      expect(result.missing).toBe(false);
    });
  }

  const unrecognized: string[] = [
    "4-6 Portionen",
    "eine Blech voller",
    "nach belieben",
    "Portionen für alle",
  ];

  for (const input of unrecognized) {
    it(`erkennt "${input}" nicht (keine erfundene Zahl)`, () => {
      const result = parseYield(input);
      expect(result.servings).toBeNull();
      expect(result.missing).toBe(false);
    });
  }

  it("markiert fehlende Angaben als missing", () => {
    expect(parseYield(null).missing).toBe(true);
    expect(parseYield("").missing).toBe(true);
    expect(parseYield(null).servings).toBeNull();
  });
});

describe("normalizeExtracted", () => {
  it("erzeugt eine vollständige Vorschau ohne Warnungen", () => {
    const { recipe, warnings } = normalizeExtracted(baseRecipe(), sourceUrl);
    expect(warnings).toEqual([]);
    expect(recipe.title).toBe("Apfelkuchen");
    expect(recipe.defaultServings).toBe("4");
    expect(recipe.servingsLabel).toBe("Portionen");
    expect(recipe.sourceUrl).toBe("https://example.com/rezepte/apfelkuchen");
    expect(recipe.sourceName).toBe("example.com");
    expect(recipe.ingredients).toHaveLength(1);
    expect(recipe.ingredients[0]).toMatchObject({
      rawText: "200 g Mehl",
      quantity: "200",
      unit: "g",
      ingredientName: "Mehl",
      isOptional: false,
    });
    expect(recipe.steps).toEqual([{ text: "Teig rühren." }]);
  });

  it("stripped HTML aus Titel, Beschreibung und Schritten", () => {
    const { recipe, warnings } = normalizeExtracted(
      {
        title: "  Grüner <em>Salat</em>  ",
        description: "<p>Schnell &amp; frisch.</p>",
        yield: "2 Portionen",
        ingredients: ["<b>1</b> Gurke"],
        steps: ["<span>Schneiden.</span>"],
      },
      sourceUrl,
    );
    expect(warnings).toEqual([]);
    expect(recipe.title).toBe("Grüner Salat");
    expect(recipe.description).toBe("Schnell & frisch.");
    expect(recipe.ingredients[0].rawText).toBe("1 Gurke");
    expect(recipe.steps[0].text).toBe("Schneiden.");
  });

  it("warnt bei fehlendem Titel, Portionsangabe, Zutaten und Schritten", () => {
    const { recipe, warnings } = normalizeExtracted(
      { title: null, description: null, yield: null, ingredients: [], steps: [] },
      sourceUrl,
    );
    expect(recipe.title).toBe("");
    expect(recipe.defaultServings).toBe("");
    const codes = warnings.map((w) => w.code);
    expect(codes).toContain("MISSING_TITLE");
    expect(codes).toContain("SERVINGS_MISSING");
    expect(codes).toContain("MISSING_INGREDIENTS");
    expect(codes).toContain("MISSING_STEPS");
    const servingsWarning = warnings.find(
      (w) => w.code === "SERVINGS_MISSING",
    );
    expect(servingsWarning?.field).toBe("defaultServings");
  });

  it("warnt bei unklarer Portionsangabe (Bereich)", () => {
    const { recipe, warnings } = normalizeExtracted(
      { ...baseRecipe(), yield: "4-6 Portionen" },
      sourceUrl,
    );
    expect(recipe.defaultServings).toBe("");
    expect(
      warnings.some((w) => w.code === "SERVINGS_UNRECOGNIZED"),
    ).toBe(true);
  });

  it("gibt Zutatenwarnungen mit korrektem Feldindex", () => {
    const { recipe, warnings } = normalizeExtracted(
      {
        ...baseRecipe(),
        ingredients: ["200 g Mehl", "1–2 Tomaten", "Salz"],
      },
      sourceUrl,
    );
    const warning = warnings.find(
      (w) => w.code === "INGREDIENT_AMBIGUOUS",
    );
    expect(warning?.field).toBe("ingredientLines.1");
    expect(recipe.ingredients[1].quantity).toBeNull();
    expect(recipe.ingredients[1].rawText).toBe("1–2 Tomaten");
    expect(recipe.ingredients[2].ingredientName).toBe("Salz");
  });

  it("entfernt leere und doppelte Schritte, behält die Reihenfolge", () => {
    const { recipe } = normalizeExtracted(
      {
        ...baseRecipe(),
        steps: [
          "Erster Schritt.",
          "",
          "   ",
          "Erster Schritt.", // Duplikat (Container-Doppelung)
          "Zweiter Schritt.",
        ],
      },
      sourceUrl,
    );
    expect(recipe.steps).toEqual([
      { text: "Erster Schritt." },
      { text: "Zweiter Schritt." },
    ]);
  });

  it("verarbeitet Rezepte mit fehlenden optionalen Feldern (unvollständig, aber brauchbar)", () => {
    const { recipe, warnings } = normalizeExtracted(
      {
        title: "Nur Titel",
        description: null,
        yield: null,
        ingredients: ["1 Ei"],
        steps: [],
      },
      sourceUrl,
    );
    expect(recipe.title).toBe("Nur Titel");
    expect(warnings.map((w) => w.code)).toEqual([
      "SERVINGS_MISSING",
      "MISSING_STEPS",
    ]);
  });
});
