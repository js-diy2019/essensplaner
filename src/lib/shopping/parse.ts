import Decimal from "decimal.js";

/**
 * M4 AP4/AP5: Konservativer Zutaten-Parser für den Einkaufs-Generator.
 *
 * Erkennung nur bei klaren Mustern:
 *  1. Menge + bekannte Einheit + Zutat   → „250 g Mehl, gesiebt“
 *  2. Menge + Zutat (ohne Einheit)       → „2 Zwiebeln“
 *  Sonst: unstrukturiert – die Zeile bleibt EXAKT wie sie ist (Menge nie
 *  „erfunden“). Einheit und Zubereitung werden getrennt; der Name steht
 *  vor dem ersten Komma, der Zubereitungshinweis dahinter.
 */

/** Einheiten, die der Parser zuverlässig erkennt (Lowercase-Match). */
const KNOWN_UNITS = [
  "kg",
  "g",
  "l",
  "ml",
  "el",
  "tl",
  "prise",
  "prisen",
  "stück",
  "stueck",
  "stk",
  "dose",
  "dosen",
  "glas",
  "gläser",
  "glaeser",
  "packung",
  "packungen",
  "pck",
  "beutel",
  "bund",
  "knolle",
  "knollen",
  "zehe",
  "zehen",
  "scheibe",
  "scheiben",
  "würfel",
  "wuerfel",
  "wuerfelchen",
  "tasse",
  "tassen",
  "handvoll",
];

const STRUCTURED_LINE = new RegExp(
  `^(\\d+(?:[.,]\\d+)?(?:\\s*[-–]\\s*\\d+(?:[.,]\\d+)?)?)\\s+` +
    `(${KNOWN_UNITS.join("|")})\\.?\\b\\s*(.*)$`,
  "i",
);

const QTY_WITHOUT_UNIT =
  /^(\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?)\s+(.+)$/;

export type ParsedIngredient =
  | {
      structured: true;
      /** Rohe Mengenangabe wie im Text („250“, „1,5“, „1-2“). */
      rawQuantity: string;
      /** Rechenfähige Menge (Dezimal, nie gerundet). */
      quantity: Decimal;
      /** Einheit in anzeigbarer Form (EL/TL normalisiert), null ohne. */
      unit: string | null;
      name: string;
      preparation: string | null;
    }
  | { structured: false; rawText: string };

function normalizeUnit(match: string): string {
  const lower = match.toLowerCase().replace(/\.$/, "");
  if (lower === "el") return "EL";
  if (lower === "tl") return "TL";
  if (lower === "stk") return "Stk.";
  if (lower === "pck") return "Pck.";
  // Alles andere in der Schreibweise des Textes belassen:
  return match.replace(/\.$/, "");
}

function toDecimal(raw: string): Decimal | null {
  // Dezimalkomma wie in „1,5“ zulassen; Bereiche („1-2“) nehmen wir links.
  const cleaned = raw.replace(/\s*[-–]\s*\d+(?:[.,]\d+)?\s*$/, "")
    .replace(",", ".");
  try {
    const value = new Decimal(cleaned);
    return value.isFinite() && value.gte(0) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Eine Zutatenzeile analysieren. Kein Treffer bedeutet: unstrukturiert –
 * die Zeile wird nie verändert und nie „halbweise“ interpretiert.
 */
export function parseIngredient(rawText: string): ParsedIngredient {
  const trimmed = rawText.trim();
  if (trimmed === "") return { structured: false, rawText: "" };

  const withUnit = STRUCTURED_LINE.exec(trimmed);
  if (withUnit) {
    const quantity = toDecimal(withUnit[1]);
    const rest = withUnit[3].trim();
    if (quantity && rest !== "") {
      const { name, preparation } = splitNameAndPreparation(rest);
      if (name !== "") {
        return {
          structured: true,
          rawQuantity: withUnit[1].replace(/\s+/g, ""),
          quantity,
          unit: normalizeUnit(withUnit[2]),
          name,
          preparation,
        };
      }
    }
  }

  const withoutUnit = QTY_WITHOUT_UNIT.exec(trimmed);
  if (withoutUnit) {
    const quantity = toDecimal(withoutUnit[1]);
    const rest = withoutUnit[2].trim();
    // Rest darf nicht mit einer weiteren Zahl beginnen („2 3 EL“ o. Ä.):
    if (quantity && rest !== "" && !/^\d/.test(rest)) {
      const { name, preparation } = splitNameAndPreparation(rest);
      if (name !== "") {
        return {
          structured: true,
          rawQuantity: withoutUnit[1].replace(/\s+/g, ""),
          quantity,
          unit: null,
          name,
          preparation,
        };
      }
    }
  }

  return { structured: false, rawText: trimmed };
}

/**
 * „Mehl, gesiebt“ → Name „Mehl“, Zubereitung „gesiebt“. Das erste Komma
 * trennt Name und Hinweis (konservativ; die komplette Zeile bleibt in der
 * Herkunft jederzeit nachvollziehbar).
 */
function splitNameAndPreparation(rest: string): {
  name: string;
  preparation: string | null;
} {
  const commaIndex = rest.indexOf(",");
  if (commaIndex === -1) return { name: rest, preparation: null };
  const name = rest.slice(0, commaIndex).trim();
  const preparation = rest.slice(commaIndex + 1).trim();
  return { name, preparation: preparation === "" ? null : preparation };
}
