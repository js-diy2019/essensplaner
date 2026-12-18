/**
 * Generischer Fallback: schema.org-Microdata (itemtype/itemprop).
 *
 * Bewusst einfach gehalten – er fängt Seiten ab, die strukturierte Daten
 * ausschließlich als Microdata ausliefern. Reihenfolge der Pipeline:
 * JSON-LD → Microdata → registrierter Seitenadapter.
 */
import type { CheerioAPI } from "cheerio";
import type { ExtractedRecipe } from "../types";

/** Cheerio-Auswahlobjekt – strukturell aus der API abgeleitet. */
type Scope = ReturnType<CheerioAPI>;
import { isUsableRecipe } from "../types";

function elementText($: CheerioAPI, element: Scope): string {
  return element.text().replace(/\s+/g, " ").trim();
}

function firstText($: CheerioAPI, scope: Scope, selector: string): string | null {
  const found = scope.find(selector).first();
  if (found.length === 0) return null;
  const text = elementText($, found);
  return text || null;
}

/** Schritte aus einem recipeInstructions-Element (HowToStep-Texte, Listen). */
function instructionSteps($: CheerioAPI, scope: Scope): string[] {
  const texts = scope.find('[itemprop="text"]');
  if (texts.length > 0) {
    return texts
      .map((_, el) => elementText($, $(el)))
      .get()
      .filter((text) => text !== "");
  }

  const items = scope.find('[itemprop="itemListElement"]');
  if (items.length > 0) {
    return items
      .map((_, el) => {
        const item = $(el);
        const nested = item.find('[itemprop="text"]').first();
        if (nested.length > 0) return elementText($, nested);
        return elementText($, item);
      })
      .get()
      .filter((text) => text !== "");
  }

  // Reine <ol>/<ul>-Listen ohne weitere Microdata-Kennzeichnung:
  const listItems = scope.children("li");
  if (listItems.length > 0) {
    return listItems
      .map((_, el) => elementText($, $(el)))
      .get()
      .filter((text) => text !== "");
  }

  const own = elementText($, scope);
  return own ? [own] : [];
}

/**
 * Liefert das erste Recipe-Microdata-Element der Seite oder null.
 * Mehrere Rezepte auf einer Seite werden nicht vermischt (Fallback-Charakter).
 */
export function extractMicrodata($: CheerioAPI): ExtractedRecipe | null {
  const root = $('[itemtype*="schema.org/Recipe"]').first();
  if (root.length === 0) return null;

  const title = firstText($, root, '[itemprop="name"]');
  const description = firstText($, root, '[itemprop="description"]');
  const yieldText = firstText($, root, '[itemprop="recipeYield"]');

  const ingredients: string[] = [];
  root.find('[itemprop="recipeIngredient"], [itemprop="ingredients"]').each(
    (_, element) => {
      const text = elementText($, $(element));
      if (text) ingredients.push(text);
    },
  );

  const steps: string[] = [];
  root.find('[itemprop="recipeInstructions"]').each((_, element) => {
    steps.push(...instructionSteps($, $(element)));
  });

  const recipe: ExtractedRecipe = {
    title,
    description,
    yield: yieldText,
    ingredients,
    steps,
  };
  return isUsableRecipe(recipe) ? recipe : null;
}
