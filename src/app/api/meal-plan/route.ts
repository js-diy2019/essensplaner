import { apiError, apiJson } from "@/lib/api";
import { flattenZodIssues } from "@/lib/validation/auth";
import { mealPlanQuerySchema } from "@/lib/validation/meal-plan";
import { getSessionUser } from "@/server/auth/session";
import { listMealPlanEntries } from "@/server/meal-plan/service";

/**
 * GET /api/meal-plan?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Planeinträge eines Zeitraums (beide Grenzen inklusive, max.62 Tage),
 * inkl. zugehöriger Rezeptdaten in einer Abfrage.
 */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return apiError(401, "UNAUTHENTICATED", "Anmeldung erforderlich.");

  const url = new URL(request.url);
  const parsed = mealPlanQuerySchema.safeParse({
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  });
  if (!parsed.success) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "Bitte prüfe die Datumsangaben.",
      flattenZodIssues(parsed.error),
    );
  }

  const entries = await listMealPlanEntries(
    user.id,
    parsed.data.from,
    parsed.data.to,
  );
  return apiJson({ entries });
}
