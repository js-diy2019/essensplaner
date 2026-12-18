import Decimal from "decimal.js";

/**
 * Dezimalkonfiguration für alle Mengenberechnungen (M3).
 *
 * Es wird ausschließlich mit decimal.js gerechnet – nie mit binären
 * JavaScript-Zahlen. Datenbank-numeric-Werte bleiben Strings; gerundet
 * wird erst bei der Anzeige (siehe format-quantity.ts).
 */
Decimal.set({
  precision: 40,
  toExpNeg: -40,
  toExpPos: 40,
});

export { Decimal };

/**
 * Liest eine Dezimalzahl kontrolliert (Punkt und Komma).
 * Liefert null bei leer, ungültig oder nicht endlichen Werten.
 */
export function parseDecimal(raw: string | number | null | undefined): Decimal | null {
  if (raw == null) return null;
  const text =
    typeof raw === "number" ? String(raw) : raw.trim().replace(",", ".");
  if (text === "") return null;
  let value: Decimal;
  try {
    value = new Decimal(text);
  } catch {
    return null;
  }
  if (!value.isFinite()) return null;
  return value;
}
