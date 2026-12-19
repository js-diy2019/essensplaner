import { NextResponse } from "next/server";
import { requireSessionUser } from "@/server/auth/session";
import { getShoppingList } from "@/server/shopping/service";

/**
 * M4 AP7: /api/shopping-lists/[id] – Detail inklusive Posten,
 * Kategorien, Fortschritt und Herkunft (Snapshot).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  let user;
  try {
    user = await requireSessionUser();
  } catch {
    return NextResponse.json(
      { error: "Nicht authentifiziert." },
      { status: 401 },
    );
  }

  const { id } = await params;
  try {
    const list = await getShoppingList(user.id, id);
    if (!list) {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json({ list });
  } catch (cause) {
    console.error("get shopping list failed", cause);
    return NextResponse.json(
      { error: "Einkaufsliste konnte nicht geladen werden." },
      { status: 500 },
    );
  }
}
