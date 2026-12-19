import { NextResponse } from "next/server";
import { requireSessionUser } from "@/server/auth/session";
import { shoppingItemUpdateSchema } from "@/lib/validation/shopping";
import { deleteItem, updateItem } from "@/server/shopping/service";

/**
 * M4 AP7: Einkaufsposten bearbeiten (Abhaken, Kategorie korrigieren,
 * Name/Menge) und löschen.
 */
type ItemParams = { params: Promise<{ id: string; itemId: string }> };

export async function PATCH(request: Request, { params }: ItemParams) {
  let user;
  try {
    user = await requireSessionUser();
  } catch {
    return NextResponse.json(
      { error: "Nicht authentifiziert." },
      { status: 401 },
    );
  }

  const { id, itemId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = shoppingItemUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Validierung fehlgeschlagen.",
      },
      { status: 422 },
    );
  }

  try {
    const item = await updateItem(user.id, id, itemId, parsed.data);
    if (!item) {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json({ item });
  } catch (cause) {
    console.error("update shopping item failed", cause);
    return NextResponse.json(
      { error: "Posten konnte nicht aktualisiert werden." },
      { status: 500 },
    );
  }
}

export async function DELETE(_request: Request, { params }: ItemParams) {
  let user;
  try {
    user = await requireSessionUser();
  } catch {
    return NextResponse.json(
      { error: "Nicht authentifiziert." },
      { status: 401 },
    );
  }

  const { id, itemId } = await params;
  try {
    const deleted = await deleteItem(user.id, id, itemId);
    if (!deleted) {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (cause) {
    console.error("delete shopping item failed", cause);
    return NextResponse.json(
      { error: "Posten konnte nicht gelöscht werden." },
      { status: 500 },
    );
  }
}
