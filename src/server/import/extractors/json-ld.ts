/**
 * Primärer Extraktor: strukturierte Daten im JSON-LD (schema.org/Recipe).
 *
 * Verarbeitet:
 * - einzelne Recipe-Objekte, Arrays, @graph-Container
 * - @type als String oder Array, auch vollqualifiziert (https://schema.org/Recipe)
 * - mehrere <script type="application/ld+json"> – ein ungültiges Script
 *   bricht den Import nicht ab
 * - verschachtelte Haupt-Container (mainEntity, itemListElement)
 *
 * Bei mehreren Rezeptkandidaten wird nachvollziehbar der vollständigste
 * gewählt (Zutaten und Zubereitung zählen doppelt); Felder werden nie aus
 * verschiedenen Kandidaten gemischt.
 */
import type { CheerioAPI } from "cheerio";
import type { ExtractedRecipe } from "../types";
import { isUsableRecipe } from "../types";

type JsonLdNode = Record<string, unknown>;

function typeNames(node: JsonLdNode): string[] {
  const raw = node["@type"];
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .filter((t): t is string => typeof t === "string")
    .map((t) => {
      // "https://schema.org/Recipe", "schema.org/Recipe", "#Recipe" → "Recipe"
      const last = t.split(/[/#]/).filter(Boolean).pop() ?? t;
      return last.trim();
    });
}

function isRecipeType(node: JsonLdNode): boolean {
  return typeNames(node).some((name) => name.toLowerCase() === "recipe");
}

function asText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = asText(entry);
      if (text) return text;
    }
  }
  return null;
}

function asYield(value: unknown): string | null {
  if (typeof value === "string" || typeof value === "number") {
    const text = String(value).trim();
    return text ? text : null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = asYield(entry);
      if (text) return text;
    }
  }
  return null;
}

function asStringList(value: unknown): string[] {
  if (typeof value === "string" || typeof value === "number") {
    // Einzeilige Angabe: nur Zeilenumbrüche trennen (kein Komma-Splitting!).
    return String(value)
      .split(/\r?\n/)
      .map((part) => part.trim())
      .filter((part) => part !== "");
  }
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const entry of value) {
      out.push(...asStringList(entry));
    }
    return out;
  }
  return [];
}

const CONTAINER_TYPES = new Set(["howtosection", "itemlist", "recipeinstructions"]);

/**
 * Schritte flach aus Text, HowToStep, HowToSection, ListItem usw. erhalten –
 * Reihenfolge, keine Satzpunkt-Splits, leere/doppelte Containerkinder raus.
 */
function flattenInstructions(value: unknown, out: string[] = []): string[] {
  if (value == null) return out;

  if (typeof value === "string") {
    const text = value.trim();
    if (text) out.push(text);
    return out;
  }

  if (Array.isArray(value)) {
    for (const entry of value) flattenInstructions(entry, out);
    return out;
  }

  if (typeof value !== "object") return out;
  const node = value as JsonLdNode;

  if (Array.isArray(node.itemListElement)) {
    // Container: nur die Kinder übernehmen, nie den Containernamen als Schritt.
    flattenInstructions(node.itemListElement, out);
    return out;
  }

  const text = asText(node.text);
  if (text) {
    out.push(text);
    return out;
  }

  if (node.item && typeof node.item === "object") {
    flattenInstructions(node.item, out);
    return out;
  }

  const types = typeNames(node).map((t) => t.toLowerCase());
  const isContainer = types.some((t) => CONTAINER_TYPES.has(t));
  if (!isContainer) {
    const name = asText(node.name);
    if (name) out.push(name);
  }
  return out;
}

function recipeFromNode(node: JsonLdNode): ExtractedRecipe {
  const ingredientSource = node.recipeIngredient ?? node.ingredients;
  const stepSource = node.recipeInstructions ?? node.instructions;
  return {
    title: asText(node.name),
    description: asText(node.description),
    yield: asYield(node.recipeYield),
    ingredients: asStringList(ingredientSource),
    steps: flattenInstructions(stepSource),
  };
}

function collectCandidates(value: unknown, out: ExtractedRecipe[]): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectCandidates(entry, out);
    return;
  }
  if (!value || typeof value !== "object") return;
  const node = value as JsonLdNode;

  if (isRecipeType(node)) {
    const recipe = recipeFromNode(node);
    if (isUsableRecipe(recipe)) out.push(recipe);
  }
  if (Array.isArray(node["@graph"])) {
    collectCandidates(node["@graph"], out);
  }
  for (const key of ["mainEntity", "itemListElement"] as const) {
    if (key in node) collectCandidates(node[key], out);
  }
}

/** Vollständigkeit bewerten – Zutaten und Schritte zählen doppelt. */
function score(recipe: ExtractedRecipe): number {
  let value = 0;
  if (recipe.title) value += 5;
  if (recipe.description) value += 1;
  if (recipe.yield) value += 1;
  value += Math.min(recipe.ingredients.length, 20) * 2;
  value += Math.min(recipe.steps.length, 20) * 2;
  return value;
}

function pickBest(candidates: ExtractedRecipe[]): ExtractedRecipe | null {
  let best: ExtractedRecipe | null = null;
  let bestScore = -1;
  for (const candidate of candidates) {
    const candidateScore = score(candidate);
    // Stabil: erster Bester gewinnt bei Gleichstand.
    if (candidateScore > bestScore) {
      best = candidate;
      bestScore = candidateScore;
    }
  }
  return best;
}

/** Extrahiert das beste Rezept aus allen JSON-LD-Skripten der Seite. */
export function extractJsonLd($: CheerioAPI): ExtractedRecipe | null {
  const candidates: ExtractedRecipe[] = [];

  $('script[type*="application/ld+json"]').each((_, element) => {
    const raw = $(element).text();
    if (!raw.trim()) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Ein fehlerhaftes Script darf den gesamten Import nicht abbrechen.
      return;
    }
    collectCandidates(parsed, candidates);
  });

  return pickBest(candidates);
}
