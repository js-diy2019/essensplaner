import { apiError, apiJson } from "@/lib/api";
import { getSessionUser } from "@/server/auth/session";
import { setRecipeFavorite } from "@/server/recipes/service";

type Params = { params: Promise<{ id: string }> };

const NOT_FOUND = () =>
  apiError(404, "NOT_FOUND", "Rezept wurde nicht gefunden.");
const UNAUTHENTICATED = () =>
  apiError(401, "UNAUTHENTICATED", "Anmeldung erforderlich.");

/**
 * PUT /api/recipes/[id]/favorite – persönlichen Favoriten setzen
 * (idempotent) → { isFavorite: true }.
 */
export async function PUT(_request: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return UNAUTHENTICATED();

  const { id } = await params;
  const result = await setRecipeFavorite(user.id, id, true);
  if (result === null) return NOT_FOUND();

  return apiJson({ isFavorite: true });
}

/**
 * DELETE /api/recipes/[id]/favorite – Favoriten entfernen (idempotent)
 * → { isFavorite: false }.
 */
export async function DELETE(_request: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return UNAUTHENTICATED();

  const { id } = await params;
  const result = await setRecipeFavorite(user.id, id, false);
  if (result === null) return NOT_FOUND();

  return apiJson({ isFavorite: false });
}
