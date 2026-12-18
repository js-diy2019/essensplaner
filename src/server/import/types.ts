/**
 * Gemeinsame Typen und Fehler für den serverseitigen URL-Import (M2).
 *
 * Die Extraktoren liefern rohe Daten (ExtractedRecipe), die Normalisierung
 * erzeugt daraus eine bearbeitbare Vorschau (PreviewRecipe) samt Warnungen.
 * Kritische Zustände werden als kontrollierter ImportError mit stabilem
 * Fehlercode und passendem HTTP-Status geworfen.
 */

/** Stabile Warnungscodes der Vorschau (nicht blockierend, immer mit Meldung). */
export type ImportWarningCode =
  | "MISSING_TITLE"
  | "MISSING_INGREDIENTS"
  | "MISSING_STEPS"
  | "SERVINGS_MISSING"
  | "SERVINGS_UNRECOGNIZED"
  | "INGREDIENT_AMBIGUOUS"
  | "INGREDIENT_UNSTRUCTURED";

export type ImportWarning = {
  code: ImportWarningCode;
  message: string;
  /** Optionale Feldzuordnung, z. B. "defaultServings" oder "ingredientLines.3". */
  field?: string;
};

/** Rohdaten aus den Extraktoren – noch nicht normalisiert, kein HTML enthalten. */
export type ExtractedRecipe = {
  title: string | null;
  description: string | null;
  yield: string | null;
  ingredients: string[];
  steps: string[];
};

/** Ein Extraktor-Name für die Vorschau (json-ld, microdata, adapter:<name>). */
export type ExtractorName = string;

/** Zutatenzeile der Vorschau (noch nicht gespeichert). */
export type PreviewIngredient = {
  /** Whitespace-normalisierter Originaltext – bleibt immer erhalten. */
  rawText: string;
  /** Dezimalzahl als String mit Punkt, z. B. "0.5" – null wenn nicht erkannt. */
  quantity: string | null;
  unit: string | null;
  /** Kann leer sein, wenn die Zeile nicht sicher strukturiert werden konnte. */
  ingredientName: string;
  preparation: string | null;
  isOptional: boolean;
};

export type PreviewStep = {
  text: string;
};

/** Rezeptvorschau – Formular- und API-Schnittstelle, noch ohne DB-Eintrag. */
export type PreviewRecipe = {
  title: string;
  description: string | null;
  defaultServings: string;
  servingsLabel: string;
  sourceUrl: string;
  sourceName: string | null;
  ingredients: PreviewIngredient[];
  steps: PreviewStep[];
};

export type ImportPreview = {
  recipe: PreviewRecipe;
  extractor: ExtractorName;
  warnings: ImportWarning[];
};

/** Fehlercodes des Import-Endpunkts. */
export type ImportErrorCode =
  | "INVALID_URL"
  | "URL_NOT_ALLOWED"
  | "FETCH_TIMEOUT"
  | "FETCH_TOO_LARGE"
  | "UNSUPPORTED_CONTENT_TYPE"
  | "FETCH_FAILED"
  | "NO_RECIPE_FOUND"
  | "RATE_LIMITED";

/** HTTP-Status je Fehlercode – konsistent dokumentiert in docs/IMPORT.md. */
export const IMPORT_ERROR_STATUS: Record<ImportErrorCode, number> = {
  INVALID_URL: 400,
  URL_NOT_ALLOWED: 400,
  FETCH_TIMEOUT: 504,
  FETCH_TOO_LARGE: 413,
  UNSUPPORTED_CONTENT_TYPE: 415,
  FETCH_FAILED: 502,
  NO_RECIPE_FOUND: 422,
  RATE_LIMITED: 429,
};

/** Kontrollierter Importfehler – wird nie mit Details/Stacktraces beantwortet. */
export class ImportError extends Error {
  readonly code: ImportErrorCode;
  readonly status: number;

  constructor(code: ImportErrorCode, message: string) {
    super(message);
    this.name = "ImportError";
    this.code = code;
    this.status = IMPORT_ERROR_STATUS[code];
  }
}

/**
 * Prüft, ob extrahierte Rohdaten überhaupt brauchbar sind.
 * Fehlende optionale Felder allein machen ein Rezept nicht unbrauchbar.
 */
export function isUsableRecipe(recipe: ExtractedRecipe): boolean {
  return (
    Boolean(recipe.title && recipe.title.trim()) ||
    recipe.ingredients.length > 0 ||
    recipe.steps.length > 0
  );
}
