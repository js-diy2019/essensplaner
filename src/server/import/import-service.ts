/**
 * Orchestrierung des URL-Imports (M2):
 *
 *   URL validieren → Rate-Limits → HTML sicher abrufen → Cheerio parsen
 *   → JSON-LD → Microdata → registrierter Adapter → normalisieren
 *   → Zutaten strukturieren → Vorschau mit Warnungen
 *
 * Speichert bewusst nichts – das Speichern läuft ausschließlich über die
 * vorhandene POST /api/recipes mit deren Validierung und Haushaltsprüfung.
 */
import "server-only";
import { load } from "cheerio";
import { envLimit, rateLimit } from "@/server/auth/rate-limit";
import { extractJsonLd } from "./extractors/json-ld";
import { extractMicrodata } from "./extractors/microdata";
import { findAdapter } from "./extractors/adapters";
import { normalizeExtracted } from "./normalize-recipe";
import { safeFetchHtml, validateImportUrl } from "./safe-fetch";
import { ImportError, type ImportPreview } from "./types";

/** Begrenzt gleichzeitige Abrufe pro Prozess (eine App-Instanz, M2). */
let inFlight = 0;

function rateLimited(message: string): ImportError {
  return new ImportError("RATE_LIMITED", message);
}

/**
 * Erzeugt eine Importvorschau für den angemeldeten Benutzer.
 * Wirft ImportError mit stabilem Code; die Vorschau enthält keinen
 * Datenbankeintrag.
 */
export async function buildImportPreview(
  userId: string,
  rawUrl: string,
): Promise<ImportPreview> {
  // Syntax + frühe Policy-Prüfung (IP-Literale, Zugangsdaten, Protokoll).
  const url = validateImportUrl(rawUrl);

  // Rate-Limit pro Benutzer (Fenster 60 s, Default 10 – konfigurierbar).
  const userLimit = rateLimit(`import:user:${userId}`, {
    limit: envLimit("IMPORT_RATE_LIMIT", 10),
    windowMs: 60_000,
  });
  if (!userLimit.ok) {
    throw rateLimited(
      `Zu viele Importversuche – bitte ${userLimit.retryAfterSeconds} Sekunden warten.`,
    );
  }

  // Zweiter Schutz vor exzessiven Anfragen an denselben Host (Fenster 10 min).
  const hostKey = `import:host:${url.hostname.toLowerCase()}:${url.port || (url.protocol === "https:" ? "443" : "80")}`;
  const hostLimit = rateLimit(hostKey, {
    limit: envLimit("IMPORT_HOST_RATE_LIMIT", 30),
    windowMs: 600_000,
  });
  if (!hostLimit.ok) {
    throw rateLimited(
      "Für diese Seite wurden zu viele Anfragen gestellt – bitte später erneut versuchen.",
    );
  }

  // Gleichzeitige Importe pro Prozess begrenzen.
  const maxConcurrent = envLimit("IMPORT_MAX_CONCURRENT", 4);
  if (inFlight >= maxConcurrent) {
    throw rateLimited(
      "Zu viele gleichzeitige Importe – bitte kurz warten.",
    );
  }

  inFlight += 1;
  try {
    const page = await safeFetchHtml(rawUrl);
    const finalUrl = new URL(page.finalUrl);
    const $ = load(page.html);

    // Pipeline: JSON-LD → Microdata → explizit registrierter Adapter.
    let extracted = extractJsonLd($);
    let extractor = "json-ld";
    if (!extracted) {
      extracted = extractMicrodata($);
      extractor = "microdata";
    }
    if (!extracted) {
      const adapter = findAdapter(finalUrl);
      if (adapter) {
        extracted = adapter.extract($, finalUrl);
        extractor = `adapter:${adapter.name}`;
      }
    }
    if (!extracted) {
      throw new ImportError(
        "NO_RECIPE_FOUND",
        "Auf der Seite wurde kein Rezept gefunden.",
      );
    }

    const { recipe, warnings } = normalizeExtracted(extracted, finalUrl);
    return { recipe, extractor, warnings };
  } finally {
    inFlight -= 1;
  }
}
