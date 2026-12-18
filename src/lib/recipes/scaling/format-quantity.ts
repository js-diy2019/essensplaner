import { Decimal } from "./decimal";

/**
 * Anzeige-Formatierung skalierte Mengen (M3):
 *
 * - höchstens drei Dezimalstellen, überflüssige Nullen entfernt
 * - deutsche Schreibweise mit Dezimalkomma
 * - gerundete Werte werden mit „ca.“ gekennzeichnet
 * - eine positive Menge erscheint nie irreführend als exakt 0
 */

export type FormattedQuantity = {
  /** Anzeigetext, z. B. „100“, „1,5“, „ca. 0,333“. */
  text: string;
  /** true, wenn die Anzeige von exaktem Wert abweicht (gerundet/„ca.“). */
  rounded: boolean;
};

export function formatScaledQuantity(value: Decimal): FormattedQuantity {
  let rounded = value.toDecimalPlaces(3, Decimal.ROUND_HALF_UP);

  // Positive Mengen nie als exakt 0 anzeigen.
  let forcedMinimum = false;
  if (rounded.isZero() && value.gt(0)) {
    rounded = new Decimal("0.001");
    forcedMinimum = true;
  }

  const wasRounded = forcedMinimum || !rounded.equals(value);

  // max.3 Dezimalstellen, trailing zeros weg: "1.500" → "1.5", "100.000" → "100"
  const plain = rounded
    .toFixed(3)
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");

  const text = wasRounded ? `ca. ${plain.replace(".", ",")}` : plain.replace(".", ",");
  return { text, rounded: wasRounded };
}
