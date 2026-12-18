import { z } from "zod";
import { apiError, apiJson } from "@/lib/api";
import { flattenZodIssues } from "@/lib/validation/auth";
import { getSessionUser } from "@/server/auth/session";
import { findDuplicateSourceCandidates } from "@/server/recipes/service";
import { buildImportPreview } from "@/server/import/import-service";
import { ImportError } from "@/server/import/types";

/**
 * POST /api/recipes/import/preview
 *
 * Ruft eine Rezeptseite kontrolliert ab und liefert eine bearbeitbare
 * Vorschau – ohne jeden Datenbankeintrag. Nur für angemeldete Benutzer.
 * Fehler kommen als konsistentes JSON mit stabilem Code; fremdes HTML,
 * Stacktraces und Verbindungsdaten werden nie zurückgegeben.
 */
export const runtime = "nodejs";

const previewRequestSchema = z.object({
  url: z
    .string({ error: "URL ist erforderlich." })
    .trim()
    .min(1, "URL ist erforderlich.")
    .max(2_048, "Die URL ist zu lang."),
});

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return apiError(401, "UNAUTHENTICATED", "Anmeldung erforderlich.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "INVALID_JSON", "Ungültige Anfrage.");
  }

  const parsed = previewRequestSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "Bitte prüfe die Eingaben.",
      flattenZodIssues(parsed.error),
    );
  }

  try {
    const preview = await buildImportPreview(user.id, parsed.data.url);
    // M3 AP6: nur lesende Duplikat-Kandidaten (kein DB-Eintrag, keine
    // Blockade – Bearbeiten bleibt möglich).
    const duplicateCandidates = await findDuplicateSourceCandidates(
      user.id,
      parsed.data.url,
    );
    return apiJson({ ...preview, duplicateCandidates });
  } catch (error) {
    if (error instanceof ImportError) {
      // Nur kontrollierter Code + Meldung – keine Details/Stacktraces.
      return apiError(error.status, error.code, error.message);
    }
    // Kein Logging von Inhalten oder Ursachen (Fremddaten/Secrets-Schutz).
    return apiError(
      500,
      "INTERNAL_ERROR",
      "Import fehlgeschlagen. Bitte erneut versuchen.",
    );
  }
}
