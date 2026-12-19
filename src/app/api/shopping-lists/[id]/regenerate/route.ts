import { NextResponse } from "next/server";
import { requireSessionUser } from "@/server/auth/session";
import { regenerateShoppingList } from "@/server/shopping/service";

/**
 * M4 AP7: Neu berechnen – generierte Posten und Häkchen werden ersetzt,
 * manuelle Posten bleiben. Erst nach ausdrücklicher Bestätigung aufrufen.
 */
export async function POST(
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
    const list = await regenerateShoppingList(user.id, id);
    if (!list) {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json({ list });
  } catch (cause) {
    console.error("regenerate shopping list failed", cause);
    return NextResponse.json(
      { error: "Neu berechnen ist fehlgeschlagen." },
      { status: 500 },
    );
  }
}
