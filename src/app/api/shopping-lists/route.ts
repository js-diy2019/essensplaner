import { NextResponse } from "next/server";
import { envLimit, rateLimitGuard } from "@/server/auth/rate-limit";
import { requireSessionUser } from "@/server/auth/session";
import { shoppingListGenerateSchema } from "@/lib/validation/shopping";
import {
  generateShoppingList,
  listShoppingLists,
} from "@/server/shopping/service";

/**
 * M4 AP7: /api/shopping-lists – Übersicht aller Listen des Haushalts
 * und transaktionale Neuerzeugung aus dem Wochenplan.
 */
export async function GET(): Promise<NextResponse> {
  try {
    await requireSessionUser();
  } catch {
    return NextResponse.json(
      { error: "Nicht authentifiziert." },
      { status: 401 },
    );
  }

  const user = await requireSessionUser();
  const lists = await listShoppingLists(user.id);
  return NextResponse.json({ lists });
}

export async function POST(request: Request): Promise<NextResponse> {
  let user;
  try {
    user = await requireSessionUser();
  } catch {
    return NextResponse.json(
      { error: "Nicht authentifiziert." },
      { status: 401 },
    );
  }
  // M5 AP6: Rate-Limit der Listenerzeugung.
  const limited = rateLimitGuard(request, "shopping-list", user.id, {
    limit: envLimit("SHOPPING_LIST_RATE_LIMIT", 20),
    windowMs: 60_000,
  });
  if (limited) return limited;


  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = shoppingListGenerateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Validierung fehlgeschlagen.",
      },
      { status: 422 },
    );
  }

  try {
    const list = await generateShoppingList(user.id, parsed.data);
    if (!list) {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json({ list }, { status: 201 });
  } catch (cause) {
    console.error("generate shopping list failed", cause);
    return NextResponse.json(
      { error: "Einkaufsliste konnte nicht erstellt werden." },
      { status: 500 },
    );
  }
}
