import { describe, expect, it } from "vitest";
import { Decimal } from "@/lib/recipes/scaling/decimal";
import { formatScaledQuantity } from "@/lib/recipes/scaling/format-quantity";
import {
  MAX_TARGET_SERVINGS,
  parseTargetServings,
  scaleRecipe,
} from "@/lib/recipes/scaling/scale-recipe";
import type {
  ScalableIngredientLine,
  ScalableRecipe,
} from "@/lib/recipes/scaling/types";

/**
 * Unit-Tests der Portionsskalierung (M3) – reines Modul, keine DB/React.
 */

function line(
  quantity: string | null,
  unit: string | null = null,
  name = "Zutat",
  overrides: Partial<ScalableIngredientLine> = {},
): ScalableIngredientLine {
  return {
    quantity,
    unit,
    ingredientName: name,
    preparation: null,
    rawText: null,
    isOptional: false,
    ...overrides,
  };
}

function recipe(
  ingredientLines: ScalableIngredientLine[],
  defaultServings = "4",
): ScalableRecipe {
  return {
    defaultServings,
    servingsLabel: "Portionen",
    ingredientLines,
    steps: [{ text: "Schritt eins." }, { text: "Schritt zwei." }],
  };
}

function scaled(
  ingredientLines: ScalableIngredientLine[],
  target: string,
  defaultServings = "4",
) {
  const parsed = parseTargetServings(target);
  expect(parsed).not.toBeNull();
  const result = scaleRecipe(recipe(ingredientLines, defaultServings), parsed!);
  if (!result.ok) throw new Error(`scaleRecipe fehlgeschlagen: ${result.code}`);
  return result;
}

describe("Skalierung – Beispieltabelle aus der Arbeitsanweisung", () => {
  const cases: Array<{
    quantity: string;
    unit: string | null;
    base: string;
    target: string;
    expectedQuantity: string;
    expectedUnit: string | null;
    label: string;
  }> = [
    {
      label: "200 g,4 Portionen →2 →100 g",
      quantity: "200",
      unit: "g",
      base: "4",
      target: "2",
      expectedQuantity: "100",
      expectedUnit: "g",
    },
    {
      label: "200 g,4 Portionen →6 →300 g",
      quantity: "200",
      unit: "g",
      base: "4",
      target: "6",
      expectedQuantity: "300",
      expectedUnit: "g",
    },
    {
      label: "500 g,4 Portionen →8 →1 kg",
      quantity: "500",
      unit: "g",
      base: "4",
      target: "8",
      expectedQuantity: "1",
      expectedUnit: "kg",
    },
    {
      label: "750 ml,4 Portionen →8 →1,5 l",
      quantity: "750",
      unit: "ml",
      base: "4",
      target: "8",
      expectedQuantity: "1,5",
      expectedUnit: "l",
    },
    {
      label: "2 EL,4 Portionen →2 →1 EL",
      quantity: "2",
      unit: "EL",
      base: "4",
      target: "2",
      expectedQuantity: "1",
      expectedUnit: "EL",
    },
    {
      label: "1 Ei,4 Portionen →3 →0,75 Ei (kein Runden)",
      quantity: "1",
      unit: null,
      base: "4",
      target: "3",
      expectedQuantity: "0,75",
      expectedUnit: null,
    },
  ];

  for (const testCase of cases) {
    it(testCase.label, () => {
      const result = scaled(
        [line(testCase.quantity, testCase.unit, "Zutat")],
        testCase.target,
        testCase.base,
      );
      expect(result.recipe.ingredientLines[0].quantity).toBe(
        testCase.expectedQuantity,
      );
      expect(result.recipe.ingredientLines[0].unit).toBe(
        testCase.expectedUnit,
      );
    });
  }
});

describe("Skalierung – Faktoren und Dezimalwerte", () => {
  it("halbieren und verdoppeln", () => {
    const half = scaled([line("200", "g")], "2");
    expect(half.factor).toBe("0,5");
    expect(half.recipe.ingredientLines[0].quantity).toBe("100");

    const double = scaled([line("200", "g")], "8");
    expect(double.factor).toBe("2");
    expect(double.recipe.ingredientLines[0].quantity).toBe("400");
  });

  it("nicht ganzzahliger Faktor (4 →3 =0,75)", () => {
    const result = scaled([line("8", "Stück")], "3");
    expect(result.recipe.ingredientLines[0].quantity).toBe("6");
  });

  it("dezimale Zielportionen (4 →2,5)", () => {
    const result = scaled([line("200", "g")], "2,5");
    expect(result.factor).toBe("0,625");
    expect(result.recipe.ingredientLines[0].quantity).toBe("125");
  });

  it("dezimale Standardportionen (2,5 →5)", () => {
    const result = scaled([line("100", "g")], "5", "2.5");
    expect(result.factor).toBe("2");
    expect(result.recipe.ingredientLines[0].quantity).toBe("200");
  });

  it("0,1-artige Werte erzeugen keine Float-Artefakte", () => {
    const exact = scaled([line("0.1", "g")], "0.3", "0.1");
    expect(exact.recipe.ingredientLines[0].quantity).toBe("0,3");

    const repeating = scaled([line("1", "g")], "1", "3");
    // Faktor 1/3 → Anzeige max.3 Dezimalstellen mit ca.
    expect(repeating.recipe.ingredientLines[0].quantity).toBe("ca. 0,333");
  });
});

describe("Skalierung – was NICHT verändert wird", () => {
  it("Zutaten ohne Menge bleiben unverändert", () => {
    const unchanged = line(null, null, "Salz und Pfeffer");
    const result = scaled([unchanged], "8");
    expect(result.recipe.ingredientLines[0]).toEqual(unchanged);
  });

  it("Bereiche und Alternativen bleiben unverändert (nicht geraten)", () => {
    const range = line(null, null, "Tomaten", { rawText: "1–2 Tomaten" });
    const alternative = line(null, null, "Tomaten", {
      rawText: "100 g oder1 Dose",
    });
    const result = scaled([range, alternative], "6");
    expect(result.recipe.ingredientLines[0]).toEqual(range);
    expect(result.recipe.ingredientLines[1]).toEqual(alternative);
  });

  it("Zutatenname, Zubereitung und rawText bleiben unverändert", () => {
    const rich = line("200", "g", "Zwiebeln", {
      preparation: "fein gewürfelt",
      rawText: "200 g Zwiebeln, fein gewürfelt",
      isOptional: true,
    });
    const result = scaled([rich], "8");
    const output = result.recipe.ingredientLines[0];
    expect(output.ingredientName).toBe("Zwiebeln");
    expect(output.preparation).toBe("fein gewürfelt");
    expect(output.rawText).toBe("200 g Zwiebeln, fein gewürfelt");
    expect(output.isOptional).toBe(true);
    expect(output.quantity).toBe("400");
  });

  it("Zubereitungsschritte und Portionsbezeichnung bleiben unverändert", () => {
    const input = recipe([line("200", "g")]);
    const parsed = parseTargetServings("8")!;
    const result = scaleRecipe(input, parsed);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.recipe.steps).toEqual(input.steps);
    expect(result.recipe.servingsLabel).toBe("Portionen");
    expect(result.recipe.defaultServings).toBe("4");
  });

  it("gespeicherte Standardportionen werden nie mitverändert", () => {
    const result = scaled([line("200", "g")], "2");
    expect(result.recipe.defaultServings).toBe("4");
  });
});

describe("Skalierung – Einheiten und Umrechnungen", () => {
  it("rechnet nie zwischen Masse und Volumen um", () => {
    const grams = scaled([line("500", "g")], "6");
    expect(grams.recipe.ingredientLines[0].quantity).toBe("750");
    expect(grams.recipe.ingredientLines[0].unit).toBe("g"); // g bleibt g (<1000)

    const ml = scaled([line("500", "ml")], "6");
    expect(ml.recipe.ingredientLines[0].unit).toBe("ml"); // kein g/ml-Wechsel
  });

  it("skaliert g und ml ohne Umrechnung, solange der Wert unter1000 bleibt", () => {
    const result = scaled([line("400", "g"), line("400", "ml")], "6");
    expect(result.recipe.ingredientLines[0]).toMatchObject({
      quantity: "600",
      unit: "g",
    });
    expect(result.recipe.ingredientLines[1]).toMatchObject({
      quantity: "600",
      unit: "ml",
    });
  });

  it("skaliert Stück, EL, TL und unbekannte Einheiten ohne Runden", () => {
    const result = scaled(
      [
        line("3", "Stück"),
        line("2", "EL"),
        line("1", "TL"),
        line("2", "Bund"),
        line("1", "Dose"),
      ],
      "3",
    );
    expect(result.recipe.ingredientLines.map((l) => l.quantity)).toEqual([
      "2,25",
      "1,5",
      "0,75",
      "1,5",
      "0,75",
    ]);
    expect(result.recipe.ingredientLines.map((l) => l.unit)).toEqual([
      "Stück",
      "EL",
      "TL",
      "Bund",
      "Dose",
    ]);
  });

  it("setzt g→kg und ml→l erst ab1000 um", () => {
    const justBelow = scaled([line("250", "g")], "8");
    expect(justBelow.recipe.ingredientLines[0]).toMatchObject({
      quantity: "500",
      unit: "g",
    });

    const exactly = scaled([line("500", "g")], "8");
    expect(exactly.recipe.ingredientLines[0]).toMatchObject({
      quantity: "1",
      unit: "kg",
    });

    const volume = scaled([line("500", "ml")], "8");
    expect(volume.recipe.ingredientLines[0]).toMatchObject({
      quantity: "1",
      unit: "l",
    });

    // Gespeichertes kg/l bleibt wie es ist (keine Rück-/Weiterumrechnung).
    const alreadyKg = scaled([line("2", "kg")], "8");
    expect(alreadyKg.recipe.ingredientLines[0]).toMatchObject({
      quantity: "4",
      unit: "kg",
    });
  });

  it("behält bei Faktor1 exakt die gespeicherte Darstellung", () => {
    const result = scaled([line("1.500", "g"), line("1500", "g")], "4");
    expect(result.factor).toBe("1");
    expect(result.recipe.ingredientLines[0]).toMatchObject({
      quantity: "1.500",
      unit: "g",
    });
    // Auch ≥1000 wird bei Faktor1 NICHT in kg umgerechnet:
    expect(result.recipe.ingredientLines[1]).toMatchObject({
      quantity: "1500",
      unit: "g",
    });
  });
});

describe("parseTargetServings – Validierung", () => {
  it("akzeptiert gültige positive Zielmengen mit Punkt und Komma", () => {
    expect(parseTargetServings("2")?.toFixed()).toBe("2");
    expect(parseTargetServings("2,5")?.toFixed()).toBe("2.5");
    expect(parseTargetServings("0.5")?.toFixed()).toBe("0.5");
    expect(parseTargetServings(" 4 ")?.toFixed()).toBe("4");
    expect(parseTargetServings(String(MAX_TARGET_SERVINGS))?.toFixed()).toBe(
      String(MAX_TARGET_SERVINGS),
    );
  });

  it("lehnt ungültige, nicht positive oder extreme Eingaben ab", () => {
    expect(parseTargetServings("")).toBeNull();
    expect(parseTargetServings("0")).toBeNull();
    expect(parseTargetServings("-1")).toBeNull();
    expect(parseTargetServings("abc")).toBeNull();
    expect(parseTargetServings("1e999")).toBeNull();
    expect(parseTargetServings("NaN")).toBeNull();
    expect(parseTargetServings("Infinity")).toBeNull();
    expect(parseTargetServings("10000")).toBeNull(); // > MAX_TARGET_SERVINGS
    expect(parseTargetServings("4.123")).toBeNull(); // zu viele Dezimalstellen
  });

  it("skaliert nie mit ungültiger Zielmenge oder ungültiger Basis", () => {
    const r1 = scaleRecipe(recipe([line("200", "g")]), new Decimal("-1"));
    expect(r1).toEqual({ ok: false, code: "INVALID_TARGET" });

    const r2 = scaleRecipe(recipe([line("200", "g")], "0"), new Decimal("2"));
    expect(r2).toEqual({ ok: false, code: "INVALID_BASE" });

    const r3 = scaleRecipe(recipe([line("200", "g")]), new Decimal("NaN"));
    expect(r3).toEqual({ ok: false, code: "INVALID_TARGET" });
  });
});

describe("formatScaledQuantity – Rundung und Darstellung", () => {
  const cases: Array<[string, string, boolean]> = [
    ["1", "1", false],
    ["1.5", "1,5", false],
    ["100", "100", false],
    ["0.75", "0,75", false],
    ["1234.5678", "ca. 1234,568", true],
    ["0.3333333333333333", "ca. 0,333", true],
    ["1.9999", "ca. 2", true],
    ["0.0001", "ca. 0,001", true], // nie irreführende0
    ["0", "0", false],
  ];

  for (const [input, expected, rounded] of cases) {
    it(`${input} → "${expected}"`, () => {
      const result = formatScaledQuantity(new Decimal(input));
      expect(result.text).toBe(expected);
      expect(result.rounded).toBe(rounded);
    });
  }

  it("erzeugt keine langen Float-Artefakte", () => {
    const result = formatScaledQuantity(new Decimal("1").dividedBy(3));
    expect(result.text).toBe("ca. 0,333");
    expect(result.text).not.toMatch(/0,33333/);
  });
});
