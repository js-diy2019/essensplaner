import { describe, expect, it } from "vitest";
import { recipeInputSchema } from "@/lib/validation/recipe";

const validRecipe = {
  title: "Kaiserschmarrn",
  description: "Süßes Gericht",
  defaultServings: 4,
  servingsLabel: "Portionen",
  sourceUrl: "https://example.de/rezept",
  sourceName: "Kochbuch",
  ingredientLines: [
    { quantity: "250", unit: "g", ingredientName: "Mehl", preparation: "gesiebt" },
    { quantity: "4", ingredientName: "Eier", isOptional: true },
  ],
  steps: [{ text: "Teig verrühren." }, { text: "Braten." }],
};

describe("recipeInputSchema", () => {
  it("akzeptiert ein vollständiges gültiges Rezept", () => {
    const result = recipeInputSchema.safeParse(validRecipe);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.defaultServings).toBe("4.00");
    expect(result.data.servingsLabel).toBe("Portionen");
    expect(result.data.ingredientLines).toHaveLength(2);
    expect(result.data.ingredientLines[1].isOptional).toBe(true);
  });

  it("lehnt einen leeren Titel ab", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      title: "   ",
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0].message).toBe("Titel ist erforderlich.");
  });

  it("lehnt Titel über 200 Zeichen ab", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      title: "x".repeat(201),
    });
    expect(result.success).toBe(false);
  });

  it("akzeptiert Portionsangaben als String und Zahl und normalisiert auf zwei Nachkommastellen", () => {
    for (const servings of [2, "2", 2.5, "2.5"]) {
      const result = recipeInputSchema.safeParse({
        ...validRecipe,
        defaultServings: servings,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.defaultServings).toBe(
          Number(servings).toFixed(2),
        );
      }
    }
  });

  it("lehnt Portionen von 0, negativ, NaN und übermäßig ab", () => {
    for (const servings of [0, -1, "abc", NaN, 1_000_000]) {
      const result = recipeInputSchema.safeParse({
        ...validRecipe,
        defaultServings: servings,
      });
      expect(result.success, `servings=${String(servings)}`).toBe(false);
    }
  });

  it("akzeptiert fehlende Portionen-Defaults nicht (Pflichtfeld)", () => {
    const rest: Record<string, unknown> = { ...validRecipe };
    delete rest.defaultServings;
    const result = recipeInputSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("normalisiert leere Zutatenzeilen und behält mindestens eine", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      ingredientLines: [
        { ingredientName: "" },
        { ingredientName: "   " },
        { ingredientName: "Mehl" },
      ],
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.ingredientLines).toHaveLength(1);
    expect(result.data.ingredientLines[0].ingredientName).toBe("Mehl");
  });

  it("lehnt ab, wenn nur leere Zutatenzeilen kommen", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      ingredientLines: [{ ingredientName: "" }, { ingredientName: "  " }],
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0].message).toBe(
      "Mindestens eine Zutatenzeile ist erforderlich.",
    );
  });

  it("lehnt teilweise gefüllte Zutatenzeile ohne Namen ab (Feldfehler)", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      ingredientLines: [{ quantity: "4" }],
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues.find(
      (i) => i.path.join(".") === "ingredientLines.0.ingredientName",
    );
    expect(issue?.message).toBe("Zutatenname ist erforderlich.");
  });

  it("normalisiert leere Schrittzeilen und behält mindestens einen", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      steps: [{ text: "" }, { text: "  " }, { text: "Schritt eins" }],
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.steps).toHaveLength(1);
    expect(result.data.steps[0].text).toBe("Schritt eins");
  });

  it("lehnt ab, wenn keine nicht leeren Schritte kommen", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      steps: [{ text: "   " }],
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0].message).toBe(
      "Mindestens ein Zubereitungsschritt ist erforderlich.",
    );
  });

  it("akzeptiert Mengen >= 0 und normalisiert Leerstring auf null", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      ingredientLines: [
        { ingredientName: "a", quantity: "0" },
        { ingredientName: "b", quantity: "" },
        { ingredientName: "c", quantity: 1.5 },
      ],
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.ingredientLines[0].quantity).toBe("0");
    expect(result.data.ingredientLines[1].quantity).toBeNull();
    expect(result.data.ingredientLines[2].quantity).toBe("1.5");
  });

  it("lehnt negative, nicht-endliche und nicht-numerische Mengen ab", () => {
    for (const quantity of ["-1", "abc", "1e999", "Infinity", "1,5"]) {
      const result = recipeInputSchema.safeParse({
        ...validRecipe,
        ingredientLines: [{ ingredientName: "a", quantity }],
      });
      expect(result.success, `quantity=${quantity}`).toBe(false);
    }
  });

  it("prüft Quell-URLs: nur http/https, sonst Fehler", () => {
    const ok = recipeInputSchema.safeParse({
      ...validRecipe,
      sourceUrl: "http://example.de/x",
    });
    expect(ok.success).toBe(true);

    for (const url of ["ftp://example.de", "javascript:alert(1)", "not-a-url"]) {
      const result = recipeInputSchema.safeParse({
        ...validRecipe,
        sourceUrl: url,
      });
      expect(result.success, url).toBe(false);
    }
  });

  it("normalisiert leere optionale Textfelder auf null", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      description: "  ",
      sourceUrl: "  ",
      sourceName: "",
      ingredientLines: [
        { ingredientName: "Mehl", unit: "", preparation: "  ", rawText: "" },
      ],
      steps: [{ text: "s" }],
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.description).toBeNull();
    expect(result.data.sourceUrl).toBeNull();
    expect(result.data.sourceName).toBeNull();
    expect(result.data.ingredientLines[0].unit).toBeNull();
    expect(result.data.ingredientLines[0].preparation).toBeNull();
    expect(result.data.ingredientLines[0].rawText).toBeNull();
  });

  it("setzt servingsLabel auf 'Portionen', wenn leer", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      servingsLabel: "  ",
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.servingsLabel).toBe("Portionen");
  });

  it("begrenzt die Längen von Textfeldern", () => {
    const result = recipeInputSchema.safeParse({
      ...validRecipe,
      ingredientLines: [{ ingredientName: "x".repeat(201) }],
      steps: [{ text: "s" }],
    });
    expect(result.success).toBe(false);
  });
});
