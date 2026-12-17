/**
 * Registrierte Seitenadapter – ausschließlich als ergänzender Fallback,
 * wenn JSON-LD und Microdata auf einem konkreten Hostnamen nicht greifen.
 *
 * Regeln (siehe docs/IMPORT.md „Adapter hinzufügen"):
 * - exakter Hostnamen-Match (kleingeschrieben), kein Wildcard-Matching
 * - gemeinsames Extractor-Interface wie json-ld/microdata
 * - nur kurze, getestete HTML-Fixtures, kein JavaScript fremder Seiten
 * - keine Umgehung von Login/Captcha/Bot-Schutz
 *
 * Die Registry ist leer, solange die strukturierten Formate ausreichen –
 * ein bestimmtes Portal ist keine Voraussetzung für M2.
 */
import type { CheerioAPI } from "cheerio";
import type { ExtractedRecipe } from "../../types";

export type SiteAdapter = {
  /** Kurzer Bezeichner, erscheint als extractor: "adapter:<name>". */
  name: string;
  /** Explizite Hostnamen (exakter Treffer, kleingeschrieben). */
  hostnames: readonly string[];
  /** Liefert ein Rezept oder null, wenn der Adapter nicht greift. */
  extract: ($: CheerioAPI, url: URL) => ExtractedRecipe | null;
};

/** Explizite Registry – der Pipeline-Step läuft nur bei vorhandenem Treffer. */
export const siteAdapters: readonly SiteAdapter[] = [];

/** Findet den Adapter für die End-URL (nach Redirects), falls vorhanden. */
export function findAdapter(url: URL): SiteAdapter | undefined {
  const hostname = url.hostname.toLowerCase();
  return siteAdapters.find((adapter) => adapter.hostnames.includes(hostname));
}
