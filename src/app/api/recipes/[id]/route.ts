import { apiError, apiJson } from "@/lib/api";
import { flattenZodIssues } from "@/lib/validation/auth";
import { recipeInputSchema } from "@/lib/validation/recipe";
import { getSessionUser } from "@/server/auth/session";
import { envLimit, rateLimitGuard } from "@/server/auth/rate-limit";
import {
  deleteRecipe,
  getRecipe,
  updateRecipe,
} from "@/server/recipes/service";

type Params = { params: Promise<{ id: string }> };

const NOT_FOUND = () =>
  apiError(404, "NOT_FOUND", "Rezept wurde nicht gefunden.");
const UNAUTHENTICATED = () =>
  apiError(401, "UNAUTHENTICATED", "Anmeldung erforderlich.");

/** GET /api/recipes/[id] */
export async function GET(_request: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return UNAUTHENTICATED();

  const { id } = await params;
  const recipe = await getRecipe(user.id, id);
  if (!recipe) return NOT_FOUND();

  return apiJson({ recipe });
}

/** PATCH /api/recipes/[id] – vollständige Bearbeitung. */
export async function PATCH(request: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return UNAUTHENTICATED();
  // M5 AP6: Rate-Limit Rezept-CRUD (Bearbeiten).
  const limited = rateLimitGuard(request, "recipes", user.id, {
    limit: envLimit("RECIPE_RATE_LIMIT", 30),
    windowMs: 60_000,
  });
  if (limited) return limited;

  const { id } = await params;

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
    recipe = await updateRecipe(user.id, id, parsed.data);
  } catch {
    return apiError(
      500,
      "INTERNAL_ERROR",
      "Rezept konnte nicht gespeichert werden.",
    );
  }
  // Fehlt oder ist fremd: einheitlich 404.
  if (!recipe) return NOT_FOUND();

  return apiJson({ recipe });
}

/** DELETE /api/recipes/[id] */
export async function DELETE(request: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return UNAUTHENTICATED();
  // M5 AP6: Rate-Limit Rezept-CRUD (Löschen).
  const limited = rateLimitGuard(request, "recipes", user.id, {
    limit: envLimit("RECIPE_RATE_LIMIT", 30),
    windowMs: 60_000,
  });
  if (limited) return limited;

  const { id } = await params;
  let deleted: boolean;
  try {
    deleted = await deleteRecipe(user.id, id);
  } catch {
    return apiError(
      500,
      "INTERNAL_ERROR",
      "Rezept konnte nicht gelöscht werden.",
    );
  }
  if (!deleted) return NOT_FOUND();

  return apiJson({ ok: true });
}
