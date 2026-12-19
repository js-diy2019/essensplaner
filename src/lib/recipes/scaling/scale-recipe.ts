import { Decimal, parseDecimal } from "./decimal";
import { formatScaledQuantity } from "./format-quantity";
import type { ScaleResult, ScalableRecipe } from "./types";
import { maybeUpgradeForDisplay } from "./units";

/**
 * Portionsskalierung als rein berechnendes Fachmodul (M3).
 *
 *   Faktor = gewünschte Menge / gespeicherte Standardmenge
 *   skalierte Zutatenmenge = gespeicherte Zutatenmenge × Faktor
 *
 * Es werden ausschließlich Zutatenzeilen mit eindeutiger numerischer
 * `quantity` verändert – Bereiche, Alternativen und mengenlose Zeilen
 * bleiben unverändert. Rohdaten (`rawText`), Zutatenname, Zubereitung,
 * Schritte und die gespeicherten Standardportionen werden nie verändert
 * und nichts in einer Datenbank geschrieben.
 */

/** Obere fachliche Grenze der Zielmenge (begrenst extreme Eingaben). */
export const MAX_TARGET_SERVINGS = 9999;

/** Maximal erlaubte Dezimalstellen in der Zielmengen-Eingabe. */
export const MAX_TARGET_DECIMALS = 2;

/**
 * Validiert eine Zielmengen-Eingabe (Punkt oder Komma):
 * endlich, > 0, ≤ MAX_TARGET_SERVINGS, höchstens MAX_TARGET_DECIMALS
 * Nachkommastellen. Liefert null bei ungültiger Eingabe.
 */
export function parseTargetServings(raw: string): Decimal | null {
  const value = parseDecimal(raw);
  if (value === null) return null;
  if (value.lte(0)) return null;
  if (value.gt(MAX_TARGET_SERVINGS)) return null;
  if (value.decimalPlaces() > MAX_TARGET_DECIMALS) return null;
  return value;
}

/**
 * Skaliert ein Rezept auf die Zielmenge. Bei Faktor 1 (oder ungültiger
 * Zielmenge als `INVALID_TARGET`) bleiben die gespeicherten Darstellungen
 * unverändert; der Faktor-String ist der Anzeigewert für die Oberfläche.
 */
export function scaleRecipe(
  recipe: ScalableRecipe,
  target: Decimal,
): ScaleResult {
  if (!target.isFinite() || target.lte(0)) {
    return { ok: false, code: "INVALID_TARGET" };
  }

  const base = parseDecimal(recipe.defaultServings);
  if (base === null || base.lte(0)) {
    return { ok: false, code: "INVALID_BASE" };
  }

  const factor = target.dividedBy(base);
  const factorDisplay = factor.eq(1)
    ? "1"
    : formatScaledQuantity(factor).text;

  // Faktor 1: exakt die gespeicherten Originaldarstellungen.
  if (factor.eq(1)) {
    return { ok: true, factor: factorDisplay, recipe };
  }

  const ingredientLines = recipe.ingredientLines.map((line) => {
    const quantity = parseDecimal(line.quantity);
    if (quantity === null) {
      // Keine eindeutige numerische Menge (Bereich, Alternative, leer):
      // Zeile vollständig unverändert lassen, nichts raten.
      return line;
    }

    const scaled = quantity.times(factor);
    const upgraded = maybeUpgradeForDisplay(scaled, line.unit);
    const formatted = formatScaledQuantity(upgraded.value);

    return {
      ...line,
      quantity: formatted.text,
      unit: upgraded.unit,
    };
  });

  return {
    ok: true,
    factor: factorDisplay,
    recipe: { ...recipe, ingredientLines },
  };
}
