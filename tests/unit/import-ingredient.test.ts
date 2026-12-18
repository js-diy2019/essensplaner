import { describe, expect, it } from "vitest";
import { parseIngredient } from "@/server/import/parse-ingredient";

/**
 * Tabellenbasierte Unit-Tests des Zutatenparsers (M2).
 * Kernregel: keine erfundenen Mengen/Einheiten, rawText bleibt erhalten.
 */

describe("parseIngredient – erkannte Formate", () => {
  const cases: Array<{
    input: string;
    quantity: string | null;
    unit: string | null;
    name: string;
    preparation?: string | null;
  }> = [
    { input: "200 g Mehl", quantity: "200", unit: "g", name: "Mehl" },
    { input: "1,5 EL Olivenöl", quantity: "1.5", unit: "EL", name: "Olivenöl" },
    { input: "1.5 cups flour", quantity: "1.5", unit: "cups", name: "flour" },
    { input: "1/2 TL Salz", quantity: "0.5", unit: "TL", name: "Salz" },
    { input: "½ TL Salz", quantity: "0.5", unit: "TL", name: "Salz" },
    { input: "¾ Tasse Mehl", quantity: "0.75", unit: "Tasse", name: "Mehl" },
    { input: "1 1/2 Tasse Milch", quantity: "1.5", unit: "Tasse", name: "Milch" },
    {
      input: "2 Zwiebeln, fein gewürfelt",
      quantity: "2",
      unit: null,
      name: "Zwiebeln",
      preparation: "fein gewürfelt",
    },
    {
      input: "Salz und Pfeffer",
      quantity: null,
      unit: null,
      name: "Salz und Pfeffer",
    },
    { input: "200g Mehl", quantity: "200", unit: "g", name: "Mehl" },
    { input: "12 Stück", quantity: "12", unit: "Stück", name: "" },
    { input: "3 Eier", quantity: "3", unit: null, name: "Eier" },
    { input: "1 EL Butter", quantity: "1", unit: "EL", name: "Butter" },
    { input: "500 g Hackfleisch", quantity: "500", unit: "g", name: "Hackfleisch" },
  ];

  for (const testCase of cases) {
    it(`"${testCase.input}"`, () => {
      const parsed = parseIngredient(testCase.input);
      expect(parsed).not.toBeNull();
      expect(parsed?.quantity).toBe(testCase.quantity);
      expect(parsed?.unit).toBe(testCase.unit);
      expect(parsed?.ingredientName).toBe(testCase.name);
      expect(parsed?.preparation ?? null).toBe(testCase.preparation ?? null);
      expect(parsed?.rawText).toBe(testCase.input);
      // M1-kompatibles Mengenformat (Punkt statt Komma, keine Exponenten)
      if (parsed?.quantity !== null && parsed?.quantity !== undefined) {
        expect(parsed.quantity).toMatch(/^\d+(\.\d+)?$/);
      }
    });
  }
});

describe("parseIngredient – Bereiche und Alternativen", () => {
  it("„1–2 Tomaten“: keine Einzelmenge, Warnung und Originaltext", () => {
    const parsed = parseIngredient("1–2 Tomaten");
    expect(parsed).not.toBeNull();
    expect(parsed?.quantity).toBeNull();
    expect(parsed?.unit).toBeNull();
    expect(parsed?.ingredientName).toBe("Tomaten");
    expect(parsed?.warning?.code).toBe("INGREDIENT_AMBIGUOUS");
    expect(parsed?.rawText).toBe("1–2 Tomaten");
  });

  it("„2-3 EL Zucker“: Einheit bleibt erkennbar, Menge bleibt leer", () => {
    const parsed = parseIngredient("2-3 EL Zucker");
    expect(parsed?.quantity).toBeNull();
    expect(parsed?.unit).toBe("EL");
    expect(parsed?.ingredientName).toBe("Zucker");
    expect(parsed?.warning?.code).toBe("INGREDIENT_AMBIGUOUS");
  });

  it("„2 oder 3 Eier“ wird als Alternative erkannt", () => {
    const parsed = parseIngredient("2 oder 3 Eier");
    expect(parsed?.quantity).toBeNull();
    expect(parsed?.ingredientName).toBe("Eier");
    expect(parsed?.warning?.code).toBe("INGREDIENT_AMBIGUOUS");
  });

  it("„ca. 200 g Mehl“: Menge nicht am Anfang – Warnung, Name bleibt erhalten", () => {
    const parsed = parseIngredient("ca. 200 g Mehl");
    expect(parsed?.quantity).toBeNull();
    expect(parsed?.unit).toBeNull();
    expect(parsed?.ingredientName).toBe("ca. 200 g Mehl");
    expect(parsed?.warning?.code).toBe("INGREDIENT_AMBIGUOUS");
  });
});

describe("parseIngredient – unbekannte Einheiten und Sonderfälle", () => {
  it("rät keine unbekannte Einheit („2 Bund Petersilie“)", () => {
    const parsed = parseIngredient("2 Bund Petersilie");
    expect(parsed?.quantity).toBe("2");
    expect(parsed?.unit).toBeNull();
    expect(parsed?.ingredientName).toBe("Bund Petersilie");
  });

  it("„200 g“ ohne Zutatenname bleibt unstrukturiert mit Warnung", () => {
    const parsed = parseIngredient("200 g");
    expect(parsed?.quantity).toBe("200");
    expect(parsed?.unit).toBe("g");
    expect(parsed?.ingredientName).toBe("");
    expect(parsed?.warning?.code).toBe("INGREDIENT_UNSTRUCTURED");
    expect(parsed?.rawText).toBe("200 g");
  });

  it("erkennt optionale Marker, ohne rawText zu verändern", () => {
    const parsed = parseIngredient("1 Prise Muskatnuss (optional)");
    expect(parsed?.isOptional).toBe(true);
    expect(parsed?.ingredientName).toBe("Muskatnuss");
    expect(parsed?.rawText).toBe("1 Prise Muskatnuss (optional)");
  });

  it("verarbeitet leere und whitespace-only Zeilen zu null", () => {
    expect(parseIngredient("")).toBeNull();
    expect(parseIngredient("   ")).toBeNull();
    expect(parseIngredient("\n\t ")).toBeNull();
  });

  it("übersteht sehr lange Eingaben (rawText auf 500 begrenzt)", () => {
    const long = `200 g ${"a".repeat(1000)}`;
    const parsed = parseIngredient(long);
    expect(parsed).not.toBeNull();
    expect(parsed?.rawText.length).toBeLessThanOrEqual(500);
    expect(parsed?.ingredientName.length).toBeLessThanOrEqual(200);
  });

  it("normalisiert nur Whitespace in rawText", () => {
    const parsed = parseIngredient("  200   g    Mehl  ");
    expect(parsed?.rawText).toBe("200 g Mehl");
    expect(parsed?.quantity).toBe("200");
    expect(parsed?.unit).toBe("g");
    expect(parsed?.ingredientName).toBe("Mehl");
  });

  it("behandelt ungewöhnliche Zeichen ohne Absturz", () => {
    const parsed = parseIngredient("🔥 200 g Feuer 🌶");
    expect(parsed).not.toBeNull();
    expect(parsed?.rawText).toContain("200 g Feuer");
  });

  it("rundet Brüche auf M1-kompatible Nachkommastellen", () => {
    const parsed = parseIngredient("1/3 TL Salz");
    expect(parsed?.quantity).toBe("0.333");
  });
});
