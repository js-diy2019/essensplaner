/**
 * Normalisierung extrahierter Rezeptdaten zur Vorschau (M2).
 *
 * - entfernt HTML/Entities aus allen Textwerten (serverseitig, nie im Client)
 * - erkennt Portionsangaben nur eindeutig (sonst Warnung, Feld bleibt leer)
 * - strukturiert Zutatenzeilen über parse-ingredient (rawText bleibt)
 * - bereinigt Schritte (Leere, Container-Duplikate) ohne Reihenfolge zu ändern
 * - erzeugt stabile Warnungen mit Feldzuordnung
 */
import { load } from "cheerio";
import {
  formatQuantity,
  parseIngredient,
} from "./parse-ingredient";
import type {
  ExtractedRecipe,
  ImportWarning,
  ImportWarningCode,
  PreviewIngredient,
  PreviewRecipe,
  PreviewStep,
} from "./types";

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 5_000;
const MAX_STEP_TEXT = 2_000;
const MAX_SERVINGS = 999_999.99;

/**
 * Entfernt HTML-Tags und dekodiert Entities, ohne Script-Inhalte zu
 * übernehmen. Werte werden ausschließlich als Klartext weitergereicht.
 */
export function stripHtml(value: string): string {
  if (!value) return "";
  // Blockgrenzen als Leerzeichen, damit benachbarte Elemente nicht
  // zusammenwachsen ("<p>a</p><p>b</p>" → "a b").
  const withBoundaries = value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|td|th|section|article|ul|ol|dd|dt|blockquote|figure|figcaption)>/gi, " ");
  const $ = load(`<import-text>${withBoundaries}</import-text>`);
  $("script, style, noscript, template, iframe, svg, object, embed").remove();
  return $.root().text().replace(/\s+/g, " ").trim();
}

type YieldResult = {
  servings: string | null;
  label: string;
  missing: boolean;
};

/**
 * Erkennt nur eindeutige Portionsangaben:
 *   "4", "4 Portionen", "für 4 Personen", "4 servings", "12 Stück"
 * Bereiche und Freitext ("eine Blech voller") bleiben unerkannt.
 */
export function parseYield(raw: string | null): YieldResult {
  const text = stripHtml(raw ?? "");
  if (text === "") {
    return { servings: null, label: "Portionen", missing: true };
  }

  // Bereiche wie "4-6 Portionen" nie als Einzelzahl interpretieren.
  if (/^\d+\s*(?:[-–—]|bis)\s*\d+/.test(text)) {
    return { servings: null, label: "Portionen", missing: false };
  }

  const match =
    /^(?:für\s+|ca\.?\s+|etwa\s+|rund\s+)?(\d+(?:[.,]\d+)?)\s*(.*)$/i.exec(
      text,
    );
  if (!match) {
    // "eine Blech voller" o. Ä. – keine erfundene Portionszahl.
    return { servings: null, label: "Portionen", missing: false };
  }

  const value = Number(match[1].replace(",", "."));
  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    value > MAX_SERVINGS
  ) {
    return { servings: null, label: "Portionen", missing: false };
  }

  const rest = match[2].trim();
  if (rest === "") {
    return { servings: formatQuantity(value), label: "Portionen", missing: false };
  }

  const firstWordMatch = /^([\wäöüß-]+)/i.exec(rest);
  const firstWord = (firstWordMatch?.[1] ?? "").toLowerCase();

  // Wörter, die keine Portionsbezeichnung sein können.
  if (
    firstWord === "" ||
    ["oder", "or", "mehr", "about", "ca", "circa", "ungefähr"].includes(firstWord)
  ) {
    return { servings: null, label: "Portionen", missing: false };
  }

  let label: string;
  if (firstWord.startsWith("portion") || /^servings?$/.test(firstWord)) {
    label = "Portionen";
  } else if (firstWord.startsWith("person")) {
    label = "Personen";
  } else if (
    firstWord.startsWith("stück") ||
    firstWord.startsWith("stueck")
  ) {
    label = "Stück";
  } else {
    // Eigene Bezeichnung ("Gänge", "Pieces", …) übernehmen – änderbar.
    label = firstWordMatch![1];
  }

  return { servings: formatQuantity(value), label, missing: false };
}

function pushWarning(
  warnings: ImportWarning[],
  code: ImportWarningCode,
  message: string,
  field?: string,
): void {
  warnings.push(field ? { code, message, field } : { code, message });
}

/**
 * Normalisiert extrahierte Rohdaten zu einer bearbeitbaren Vorschau.
 * Erzeugt keine DB-Werte – Speichern erfolgt ausschließlich über die
 * vorhandene Rezept-API mit deren Validierung.
 */
export function normalizeExtracted(
  extracted: ExtractedRecipe,
  sourceUrl: URL,
): { recipe: PreviewRecipe; warnings: ImportWarning[] } {
  const warnings: ImportWarning[] = [];

  const title = stripHtml(extracted.title ?? "").slice(0, MAX_TITLE);
  if (title === "") {
    pushWarning(
      warnings,
      "MISSING_TITLE",
      "Der Rezepttitel fehlt – bitte Titel eintragen.",
    );
  }

  const descriptionRaw = extracted.description
    ? stripHtml(extracted.description).slice(0, MAX_DESCRIPTION)
    : "";
  const description = descriptionRaw === "" ? null : descriptionRaw;

  const yieldResult = parseYield(extracted.yield);
  if (yieldResult.missing) {
    pushWarning(
      warnings,
      "SERVINGS_MISSING",
      "Keine Portionsangabe gefunden – bitte Standardportionen eintragen.",
      "defaultServings",
    );
  } else if (yieldResult.servings === null) {
    pushWarning(
      warnings,
      "SERVINGS_UNRECOGNIZED",
      "Die Portionsangabe konnte nicht eindeutig erkannt werden – bitte prüfen.",
      "defaultServings",
    );
  }

  const ingredients: PreviewIngredient[] = [];
  for (const rawLine of extracted.ingredients) {
    const cleaned = stripHtml(rawLine);
    const parsed = parseIngredient(cleaned);
    if (!parsed) continue;
    const index = ingredients.length;
    if (parsed.warning) {
      pushWarning(
        warnings,
        parsed.warning.code,
        parsed.warning.message,
        `ingredientLines.${index}`,
      );
    }
    ingredients.push({
      rawText: parsed.rawText,
      quantity: parsed.quantity,
      unit: parsed.unit,
      ingredientName: parsed.ingredientName,
      preparation: parsed.preparation,
      isOptional: parsed.isOptional,
    });
  }
  if (ingredients.length === 0) {
    pushWarning(
      warnings,
      "MISSING_INGREDIENTS",
      "Es wurden keine Zutaten gefunden – bitte Zutaten ergänzen.",
    );
  }

  // Schritte: Reihenfolge erhalten, Leere und Container-Duplikate entfernen.
  const steps: PreviewStep[] = [];
  const seenStepTexts = new Set<string>();
  for (const rawStep of extracted.steps) {
    const text = stripHtml(rawStep).slice(0, MAX_STEP_TEXT);
    if (text === "") continue;
    const key = text.toLowerCase();
    if (seenStepTexts.has(key)) continue;
    seenStepTexts.add(key);
    steps.push({ text });
  }
  if (steps.length === 0) {
    pushWarning(
      warnings,
      "MISSING_STEPS",
      "Es wurden keine Zubereitungsschritte gefunden – bitte Schritte ergänzen.",
    );
  }

  return {
    recipe: {
      title,
      description,
      defaultServings: yieldResult.servings ?? "",
      servingsLabel: yieldResult.label,
      sourceUrl: sourceUrl.toString(),
      sourceName: sourceUrl.hostname,
      ingredients,
      steps,
    },
    warnings,
  };
}
