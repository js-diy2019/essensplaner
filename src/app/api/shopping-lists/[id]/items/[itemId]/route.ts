import { NextResponse } from "next/server";
import { requireSessionUser } from "@/server/auth/session";
import { clientIp, envLimit, rateLimit } from "@/server/auth/rate-limit";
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

  const userLimit = rateLimit(`shopping-item:user:${user.id}`, {
    limit: envLimit("SHOPPING_ITEM_RATE_LIMIT", 60),
    windowMs: 60_000,
  });
  const ipLimit = rateLimit(`shopping-item:ip:${clientIp(request.headers)}`, {
    limit: envLimit("SHOPPING_ITEM_IP_RATE_LIMIT", 120),
    windowMs: 60_000,
  });
  if (!userLimit.ok || !ipLimit.ok) {
    return NextResponse.json(
      { error: "Zu viele Anfragen." },
      {
        status: 429,
        headers: {
          "Retry-After": String(
            Math.max(userLimit.retryAfterSeconds, ipLimit.retryAfterSeconds),
          ),
        },
      },
    );
  }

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
    const result = await updateItem(user.id, id, itemId, parsed.data, {
      expectedUpdatedAt: parsed.data.expectedUpdatedAt,
    });
    if (result.status === "not-found") {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    if (result.status === "conflict") {
      // M5 AP4: Konflikt inkl. Serverzustand (kein stiller Verlust).
      return NextResponse.json(
        {
          error: "Ein anderer Nutzer hat den Posten inzwischen geändert.",
          serverItem: result.item,
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ item: result.item });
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
