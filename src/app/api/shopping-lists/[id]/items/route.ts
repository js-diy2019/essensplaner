import { NextResponse } from "next/server";
import { requireSessionUser } from "@/server/auth/session";
import { manualShoppingItemSchema } from "@/lib/validation/shopping";
import { addManualItem } from "@/server/shopping/service";

/**
 * M4 AP7: Manuellen Einkaufsposten hinzufügen (überlebt „Neu berechnen“).
 */
export async function POST(
  request: Request,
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
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = manualShoppingItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Validierung fehlgeschlagen.",
      },
      { status: 422 },
    );
  }

  try {
    const item = await addManualItem(user.id, id, parsed.data);
    if (!item) {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json({ item }, { status: 201 });
  } catch (cause) {
    console.error("add shopping item failed", cause);
    return NextResponse.json(
      { error: "Posten konnte nicht hinzugefügt werden." },
      { status: 500 },
    );
  }
}
