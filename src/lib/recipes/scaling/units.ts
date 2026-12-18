import type { Decimal } from "./decimal";

/**
 * Bewusst kleine Einheiten-Unterstützung (M3):
 * ausschließlich g ↔ kg und ml ↔ l, erst NACH der Mengenberechnung.
 *
 * - g/ml dürfen ab 1000 Einheiten für die Anzeige in kg/l umgerechnet werden.
 * - Keine Umrechnung zwischen Masse und Volumen.
 * - EL, TL, Prise, Stück, Dose, Bund, unbekannte Einheiten usw. behalten
 *   ihre gespeicherte Schreibweise; ihre Mengen werden trotzdem skaliert.
 */

/** g-artige Schreibweisen, die für die Anzeige in kg umgerechnet werden dürfen. */
const MASS_BASE_UNITS = new Set([
  "g",
  "gram",
  "gramm",
  "gramme",
  "grams",
]);

/** ml-artige Schreibweisen, die für die Anzeige in l umgerechnet werden dürfen. */
const VOLUME_BASE_UNITS = new Set([
  "ml",
  "milliliter",
  "millilitre",
  "milliliters",
  "millilitres",
]);

export type UpgradedAmount = {
  value: Decimal;
  unit: string | null;
  /** true, wenn g→kg bzw. ml→l für die Anzeige umgerechnet wurde. */
  upgraded: boolean;
};

/**
 * Führt die (nach der Mengenberechnung zulässige) Anzeigen-Umrechnung
 * durch. Alles andere bleibt unangetastet – auch ein bereits gespeichertes
 * „kg“ oder „l“ wird nie zurück oder weiter umgerechnet.
 */
export function maybeUpgradeForDisplay(
  value: Decimal,
  unit: string | null,
): UpgradedAmount {
  if (unit == null) {
    return { value, unit, upgraded: false };
  }
  const key = unit.trim().toLowerCase();
  if (MASS_BASE_UNITS.has(key) && value.gte(1000)) {
    return { value: value.dividedBy(1000), unit: "kg", upgraded: true };
  }
  if (VOLUME_BASE_UNITS.has(key) && value.gte(1000)) {
    return { value: value.dividedBy(1000), unit: "l", upgraded: true };
  }
  return { value, unit, upgraded: false };
}
