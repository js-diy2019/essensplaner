import { apiError, apiJson } from "@/lib/api";
import { getSessionUser } from "@/server/auth/session";
import { listTagsForUser } from "@/server/recipes/service";

/**
 * M3: Haushalts-Tags als Vorschläge für den Rezepteditor.
 * GET /api/tags → { tags: string[] } (Anzeigeformen, sortiert)
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return apiError(401, "UNAUTHORIZED", "Nicht angemeldet.");

  const tags = await listTagsForUser(user.id);
  return apiJson({ tags });
}
