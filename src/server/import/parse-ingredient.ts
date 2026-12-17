/**
 * Strukturierung importierter Zutatenzeilen (M2).
 *
 * Grundsätze:
 * - rawText behält den unveränderten (nur whitespace-normalisierten) Text.
 * - Keine erfundenen Mengen/Einheiten: nur klar erkannte Werte werden
 *   gesetzt, unbekannte Einheiten werden nicht geraten.
 * - Bereiche/Alternativen ("1–2 Tomaten") bleiben ohne Menge und erhalten
 *   eine Warnung; der Originaltext bleibt erhalten.
 * - Alle Zahlen laufen später erneut durch die M1-Validierung beim Speichern.
 *
 * Erkannte Formate (Auszug, vollständig in docs/IMPORT.md):
 *   200 g Mehl | 1,5 EL Olivenöl | 1/2 TL Salz | ½ TL Salz |
 *   2 Zwiebeln, fein gewürfelt | Salz und Pfeffer | 1–2 Tomaten (Warnung)
 */

export type IngredientWarningCode =
  | "INGREDIENT_AMBIGUOUS"
  | "INGREDIENT_UNSTRUCTURED";

export type ParsedIngredient = {
  /** Whitespace-normalisiert, auf M1-Länge begrenzt – bleibt immer erhalten. */
  rawText: string;
  /** Dezimalzahl mit Punkt (M1-Format), z. B. "0.5" – null wenn unklar. */
  quantity: string | null;
  unit: string | null;
  /** Leer, wenn die Zeile nicht sicher benannt werden konnte. */
  ingredientName: string;
  preparation: string | null;
  isOptional: boolean;
  warning: { code: IngredientWarningCode; message: string } | null;
};

// M1-Feldgrenzen (src/lib/validation/recipe.ts) – Vorschau liefert
// bereits passende Längen, damit das Speichern ohne Überraschungen klappt.
const MAX_RAW_TEXT = 500;
const MAX_INGREDIENT_NAME = 200;
const MAX_PREPARATION = 300;
const MAX_QUANTITY_DECIMALS = 3; // numeric(10, 3)

/** Bekannte Einheiten (Schlüssel kleingeschrieben → kanonische Ausgabe). */
const UNIT_MAP: Record<string, string> = {
  // Masse (internationale Symbole)
  g: "g", kg: "kg", mg: "mg",
  gramm: "g", gram: "g", grams: "g",
  kilogramm: "kg", kilogram: "kg", kilograms: "kg",
  // Volumen
  l: "l", ml: "ml", cl: "cl", dl: "dl",
  liter: "l", liters: "l", milliliter: "ml", milliliters: "ml",
  // Löffel
  el: "EL", tl: "TL", esslöffel: "Esslöffel", teelöffel: "Teelöffel",
  // Stück / Gebinde
  stk: "Stück", stück: "Stück", stücke: "Stück", stueck: "Stück",
  glas: "Glas", dose: "Dose", packung: "Packung", packungen: "Packungen",
  tasse: "Tasse", prise: "Prise", prisen: "Prisen",
  // Englisch (Sprache der Eingabe bleibt erhalten)
  tbsp: "tbsp", tbs: "tbsp", tsp: "tsp", cup: "cup", cups: "cups",
  pint: "pint", quart: "quart", gallon: "gallon",
  oz: "oz", lb: "lb", lbs: "lb",
  piece: "piece", pieces: "pieces", pcs: "pcs",
  pinch: "pinch", pinches: "pinch",
  // Prozentsatz
  "%": "%",
};

/** Unicode-Bruchzeichen → Wert. */
const FRACTION_MAP: Record<string, number> = {
  "½": 0.5, "¼": 0.25, "¾": 0.75,
  "⅓": 1 / 3, "⅔": 2 / 3,
  "⅕": 0.2, "⅖": 0.4, "⅗": 0.6, "⅘": 0.8,
  "⅙": 1 / 6, "⅚": 5 / 6,
  "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875,
  "⅐": 1 / 7,
};

/** Zahl auf M1-kompatible Form (Punkt-Dezimal, max. 3 Nachkommastellen). */
export function formatQuantity(value: number): string {
  const rounded = Math.round(value * 10 ** MAX_QUANTITY_DECIMALS) /
    10 ** MAX_QUANTITY_DECIMALS;
  return String(rounded);
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

type QuantityMatch = { quantity: string; after: string };

function parseLeadingQuantity(text: string): QuantityMatch | null {
  // Gemischte Zahl: "1 1/2"
  const mixed = /^(\d+)\s+(\d+)\/(\d+)(?=\s|$|[A-Za-zÄÖÜäöü])/.exec(text);
  if (mixed) {
    const whole = Number(mixed[1]);
    const numerator = Number(mixed[2]);
    const denominator = Number(mixed[3]);
    if (denominator !== 0) {
      return {
        quantity: formatQuantity(whole + numerator / denominator),
        after: text.slice(mixed[0].length),
      };
    }
  }

  // Einfache Brüche: "1/2"
  const fraction = /^(\d+)\/(\d+)(?=\s|$|[A-Za-zÄÖÜäöü])/.exec(text);
  if (fraction) {
    const numerator = Number(fraction[1]);
    const denominator = Number(fraction[2]);
    if (denominator !== 0) {
      return {
        quantity: formatQuantity(numerator / denominator),
        after: text.slice(fraction[0].length),
      };
    }
  }

  // Unicode-Bruch am Zeilenanfang: "½ TL Salz"
  const firstChar = text[0];
  if (firstChar && FRACTION_MAP[firstChar] !== undefined) {
    return {
      quantity: formatQuantity(FRACTION_MAP[firstChar]),
      after: text.slice(1),
    };
  }

  // Dezimalkomma/-punkt – nur auf vollständige Zahlenfolgen angewandt,
  // nie blindes parseFloat ("1,5" → 1.5, "200g" → 200 + Rest "g").
  const decimal = /^(\d+)(?:[.,](\d+))?(?!\d)/.exec(text);
  if (decimal) {
    const raw = decimal[2] !== undefined
      ? `${decimal[1]}.${decimal[2]}`
      : decimal[1];
    const value = Number(raw);
    if (Number.isFinite(value)) {
      return { quantity: formatQuantity(value), after: text.slice(decimal[0].length) };
    }
  }
  return null;
}

type UnitMatch = { unit: string; after: string };

function matchUnit(text: string): UnitMatch | null {
  const match = /^\s*([A-Za-zÄÖÜäöü%°µ]+)/.exec(text);
  if (!match) return null;
  const canonical = UNIT_MAP[match[1].toLowerCase()];
  if (!canonical) return null; // Unbekannte Einheit nicht raten
  return { unit: canonical, after: text.slice(match[0].length) };
}

/** Bereich/Alternative am Anfang erkennen ("1–2", "2-3", "2 oder 3"). */
function matchAmbiguousQuantity(
  text: string,
): { consumed: string } | null {
  const range = /^\s*\d+(?:[.,]\d+)?\s*(?:[-–—]|bis)\s*\d+(?:[.,]\d+)?(?=\s|$|[A-Za-zÄÖÜäöü])/.exec(text);
  if (range) return { consumed: range[0] };
  const alternative = /^\s*\d+(?:[.,]\d+)?\s+(?:oder|or)\s+\d+(?:[.,]\d+)?(?=\s|$|[A-Za-zÄÖÜäöü])/.exec(text);
  if (alternative) return { consumed: alternative[0] };
  return null;
}

const OPTIONAL_PATTERNS: RegExp[] = [
  /\s*\((?:optional|nach Belieben|nach Bedarf)\)\s*$/i,
  /\s*,\s*optional\s*$/i,
];

/**
 * Strukturiert eine einzelne Zutatenzeile.
 * Liefert null für komplett leere Eingaben.
 */
export function parseIngredient(raw: string): ParsedIngredient | null {
  const rawText = normalizeWhitespace(raw).slice(0, MAX_RAW_TEXT);
  if (rawText === "") return null;

  let work = rawText;
  let isOptional = false;
  for (const pattern of OPTIONAL_PATTERNS) {
    if (pattern.test(work)) {
      isOptional = true;
      work = work.replace(pattern, "").trim();
    }
  }

  let quantity: string | null = null;
  let unit: string | null = null;
  let warning: ParsedIngredient["warning"] = null;

  const ambiguous = matchAmbiguousQuantity(work);
  if (ambiguous) {
    warning = {
      code: "INGREDIENT_AMBIGUOUS",
      message:
        "Die Menge ist ein Bereich oder eine Alternative – bitte eine Einzelmenge eintragen.",
    };
    work = work.slice(ambiguous.consumed.length).trimStart();
    const unitMatch = matchUnit(work);
    if (unitMatch) {
      unit = unitMatch.unit;
      work = unitMatch.after;
    }
  } else {
    const quantityMatch = parseLeadingQuantity(work);
    if (quantityMatch) {
      quantity = quantityMatch.quantity;
      work = quantityMatch.after;
      const unitMatch = matchUnit(work);
      if (unitMatch) {
        unit = unitMatch.unit;
        work = unitMatch.after;
      }
    } else if (!/^\s*\d/.test(work) && /\d/.test(work)) {
      // Zahlen vorhanden, aber nicht am Anfang erkannt ("ca. 200 g Mehl")
      warning = {
        code: "INGREDIENT_AMBIGUOUS",
        message:
          "Die Mengenangabe am Zeilenanfang wurde nicht erkannt – bitte Menge prüfen.",
      };
    }
  }

  work = work.trim();
  let ingredientName = work;
  let preparation: string | null = null;

  const commaIndex = work.indexOf(",");
  if (commaIndex > 0) {
    const before = work.slice(0, commaIndex).trim();
    const after = work.slice(commaIndex + 1).trim();
    if (before !== "" && after !== "") {
      ingredientName = before;
      preparation = after.slice(0, MAX_PREPARATION);
    }
  }
  ingredientName = ingredientName.slice(0, MAX_INGREDIENT_NAME);

  if (ingredientName === "") {
    warning = {
      code: "INGREDIENT_UNSTRUCTURED",
      message:
        "Die Zutatenzeile konnte nicht sicher strukturiert werden – Originaltext beibehalten und Zutatenname ergänzen.",
    };
  }

  return {
    rawText,
    quantity,
    unit,
    ingredientName,
    preparation,
    isOptional,
    warning,
  };
}
