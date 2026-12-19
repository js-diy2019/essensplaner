/**
 * Typen der Portionsskalierung (M3) – reine Daten, ohne Abhängigkeiten.
 *
 * Skalierbar sind ausschließlich Zutatenzeilen mit eindeutiger numerischer
 * Einzelmenge (`quantity`). Alle übrigen Felder (Name, Zubereitung,
 * rawText) und die Zubereitungsschritte bleiben unverändert.
 */

export type ScalableIngredientLine = {
  quantity: string | null;
  unit: string | null;
  ingredientName: string;
  preparation: string | null;
  rawText: string | null;
  isOptional: boolean;
};

export type ScalableRecipe = {
  defaultServings: string;
  servingsLabel: string;
  ingredientLines: ScalableIngredientLine[];
  steps: Array<{ text: string }>;
};

export type ScaleResult =
  | {
      ok: true;
      /** Anzeige des Faktors, z. B. "0,5" oder "ca. 1,333". */
      factor: string;
      recipe: ScalableRecipe;
    }
  | {
      ok: false;
      code: "INVALID_TARGET" | "INVALID_BASE";
    };
