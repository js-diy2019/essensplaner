import { NextResponse } from "next/server";
import { apiError, apiJson } from "@/lib/api";
import { flattenZodIssues } from "@/lib/validation/auth";
import { recipeInputSchema } from "@/lib/validation/recipe";
import { getSessionUser } from "@/server/auth/session";
import { createRecipe, listRecipes } from "@/server/recipes/service";

/** GET /api/recipes – Rezepte des eigenen Haushalts (sortiert nach Änderung). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return apiError(401, "UNAUTHENTICATED", "Anmeldung erforderlich.");
  }

  const items = await listRecipes(user.id);
  return apiJson({ recipes: items });
}

/** POST /api/recipes – Rezept inklusive Zutaten und Schritten anlegen. */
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

  const parsed = recipeInputSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "Bitte prüfe die Eingaben.",
      flattenZodIssues(parsed.error),
    );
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
