import { NextResponse } from "next/server";
import { getSharedShoppingList } from "@/server/shopping/service";

/**
 * M4 AP9: Öffentliche Nur-Lese-Ansicht einer geteilten Einkaufsliste.
 * Keine Session, keine Schreibrechte – ungültige Tokens sind „nicht
 * gefunden“.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await params;
  try {
    const list = await getSharedShoppingList(token);
    if (!list) {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json({ list });
  } catch (cause) {
    console.error("shared shopping list failed", cause);
    return NextResponse.json(
      { error: "Einkaufsliste konnte nicht geladen werden." },
      { status: 500 },
    );
  }
}
