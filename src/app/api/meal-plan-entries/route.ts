import { NextResponse } from "next/server";
import { apiError } from "@/lib/api";
import { flattenZodIssues } from "@/lib/validation/auth";
import { createMealPlanEntrySchema } from "@/lib/validation/meal-plan";
import { getSessionUser } from "@/server/auth/session";
import { createMealPlanEntry } from "@/server/meal-plan/service";

/** POST /api/meal-plan-entries – Planeintrag anlegen (201). */
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return apiError(401, "UNAUTHENTICATED", "Anmeldung erforderlich.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "INVALID_JSON", "Ungültige Anfrage.");
  }

  const parsed = createMealPlanEntrySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "Bitte prüfe die Eingaben.",
      flattenZodIssues(parsed.error),
    );
  }

  const entry = await createMealPlanEntry(user.id, parsed.data);
  if (!entry) {
    // Fremdes/unbekanntes Rezept – einheitlich404, keine Details.
    return apiError(404, "NOT_FOUND", "Rezept wurde nicht gefunden.");
  }
  return NextResponse.json({ entry }, { status: 201 });
}
