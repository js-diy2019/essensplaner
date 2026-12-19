import { apiError, apiJson } from "@/lib/api";
import { flattenZodIssues } from "@/lib/validation/auth";
import { updateMealPlanEntrySchema } from "@/lib/validation/meal-plan";
import { getSessionUser } from "@/server/auth/session";
import {
  deleteMealPlanEntry,
  updateMealPlanEntry,
} from "@/server/meal-plan/service";

type Params = { params: Promise<{ id: string }> };

const NOT_FOUND = () =>
  apiError(404, "NOT_FOUND", "Eintrag wurde nicht gefunden.");
const UNAUTHENTICATED = () =>
  apiError(401, "UNAUTHENTICATED", "Anmeldung erforderlich.");

/** PATCH /api/meal-plan-entries/[id] – ändern oder verschieben. */
export async function PATCH(request: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return UNAUTHENTICATED();

  const { id } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "INVALID_JSON", "Ungültige Anfrage.");
  }

  const parsed = updateMealPlanEntrySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "Bitte prüfe die Eingaben.",
      flattenZodIssues(parsed.error),
    );
  }

  const entry = await updateMealPlanEntry(user.id, id, parsed.data);
  if (!entry) return NOT_FOUND();
  return apiJson({ entry });
}

/** DELETE /api/meal-plan-entries/[id] */
export async function DELETE(_request: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return UNAUTHENTICATED();

  const { id } = await params;
  const deleted = await deleteMealPlanEntry(user.id, id);
  if (!deleted) return NOT_FOUND();
  return apiJson({ deleted: true });
}
