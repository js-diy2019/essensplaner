import { NextResponse } from "next/server";
import { apiError, apiJson } from "@/lib/api";
import { flattenZodIssues } from "@/lib/validation/auth";
import { recipeInputSchema } from "@/lib/validation/recipe";
import { getSessionUser } from "@/server/auth/session";
import { envLimit, rateLimitGuard } from "@/server/auth/rate-limit";
import {
  createRecipe,
  findDuplicateSourceCandidates,
  listRecipes,
} from "@/server/recipes/service";

/**
 * GET /api/recipes – Rezepte des eigenen Haushalts (sortiert nach Änderung).
 * Optionale Filter (M3, UND-verknüpft, leer = ignoriert):
 *   ?q=…      Suche über Titel, Beschreibung, Zutatennamen
 *   ?tag=…    exakt nach normalisiertem Tag
 *   ?favorite=true  nur eigene Favoriten
 */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return apiError(401, "UNAUTHENTICATED", "Anmeldung erforderlich.");
  }

  const url = new URL(request.url);
  const items = await listRecipes(user.id, {
    q: url.searchParams.get("q") ?? undefined,
    tag: url.searchParams.get("tag") ?? undefined,
    favoriteOnly: url.searchParams.get("favorite") === "true",
  });
  return apiJson({ recipes: items });
}

/** POST /api/recipes – Rezept inklusive Zutaten und Schritten anlegen. */
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return apiError(401, "UNAUTHENTICATED", "Anmeldung erforderlich.");
  }
  // M5 AP6: Rate-Limit Rezept-CRUD (Anlegen).
  const limited = rateLimitGuard(request, "recipes", user.id, {
    limit: envLimit("RECIPE_RATE_LIMIT", 30),
    windowMs: 60_000,
  });
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "INVALID_JSON", "Ungültige Anfrage.");
  }

  // M3 AP6: „Trotzdem als Kopie speichern“ wird pro Anfrage gesetzt und
  // nie persistiert.
  const allowDuplicateSource =
    typeof body === "object" &&
    body !== null &&
    (body as { allowDuplicateSource?: unknown }).allowDuplicateSource === true;

  const parsed = recipeInputSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "Bitte prüfe die Eingaben.",
      flattenZodIssues(parsed.error),
    );
  }

  // M3 AP6: gleiche kanonische Quelle bereits vorhanden →409 mit
  // Kandidaten, sofern nicht ausdrücklich als Kopie gespeichert wird.
  if (!allowDuplicateSource) {
    const candidates = await findDuplicateSourceCandidates(
      user.id,
      parsed.data.sourceUrl ?? null,
    );
    if (candidates.length > 0) {
      const headers: HeadersInit = {};
      const firstUrl = candidates[0].sourceUrl;
      if (firstUrl) headers.Location = firstUrl;
      return NextResponse.json(
        {
          error: {
            code: "DUPLICATE_SOURCE",
            message: "Ein Rezept mit dieser Quelle ist bereits vorhanden.",
            candidates,
          },
        },
        { status: 409, headers },
      );
    }
  }

  let recipe;
  try {
    recipe = await createRecipe(user.id, parsed.data);
  } catch {
    // Konsistentes JSON-Fehlerformat, keine Details nach außen.
    return apiError(
      500,
      "INTERNAL_ERROR",
      "Rezept konnte nicht angelegt werden.",
    );
  }
  if (!recipe) {
    return apiError(
      500,
      "INTERNAL_ERROR",
      "Rezept konnte nicht angelegt werden.",
    );
  }

  return NextResponse.json({ recipe }, { status: 201 });
}
