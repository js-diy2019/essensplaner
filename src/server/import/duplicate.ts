import { canonicalizeSourceUrl } from "@/lib/recipes/canonical-url";

/**
 * M3 AP6: Duplikaterkennung über die kanonische Quell-URL.
 *
 * Reine Vergleichslogik ohne Netzwerkzugriffe:
 * - `sourceUrl` wird kanonisiert (Tracking-Parameter weg, Standardports weg,
 *   Fragment weg, Trailing-Slash normalisiert).
 * - Für jedes bestehende Rezept wird seine kanonische Quell-URL bestimmt.
 * - Übereinstimmung → die kanonische URL, sonst null.
 *
 * Rezepte ohne Quell-URL (null) sind nie Teil eines Treffers; der Titel
 * allein macht kein Duplikat.
 */
export function duplicateSourceUrl(
  existing: Array<{ sourceUrl: string | null }>,
  sourceUrl: string | null,
): string | null {
  const canonical = canonicalizeSourceUrl(sourceUrl);
  if (canonical === null) return null;

  for (const recipe of existing) {
    const otherCanonical = canonicalizeSourceUrl(recipe.sourceUrl);
    if (otherCanonical !== null && otherCanonical === canonical) {
      return canonical;
    }
  }
  return null;
}
