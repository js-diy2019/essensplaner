import { NextResponse } from "next/server";
import { requireSessionUser } from "@/server/auth/session";
import { clientIp, envLimit, rateLimit } from "@/server/auth/rate-limit";
import { syncBatchSchema } from "@/lib/validation/shopping";
import { applySyncChanges } from "@/server/shopping/service";

/**
 * M5 AP4: Batch-Synchronisation der Offline-Änderungs-Queue
 * `POST /api/shopping-lists/[id]/sync`.
 *
 * - Zod-Validierung pro Eintrag, feste Obergrenze (200 Änderungen),
 *   Körpergröße zusätzlich durch das globale Route-Limit begrenzt
 * - definiertes Ergebnis: TEILRESULTAT pro Eintrag
 *   (applied | conflict | rejected) in übermittelter Reihenfolge (FIFO)
 * - Konfliktregeln identisch zum Client (lib/offline/sync), Rate-Limit,
 *   Haushaltsabgrenzung wie alle Shopping-Routen (fremd → 404)
 */

type SyncParams = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: SyncParams) {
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

  // M5 AP4: Rate-Limit der Synchronisation (pro Nutzer und IP).
  const userLimit = rateLimit(`shopping-sync:user:${user.id}`, {
    limit: envLimit("SYNC_RATE_LIMIT", 30),
    windowMs: 60_000,
  });
  const ipLimit = rateLimit(`shopping-sync:ip:${clientIp(request.headers)}`, {
    limit: envLimit("SYNC_IP_RATE_LIMIT", 60),
    windowMs: 60_000,
  });
  if (!userLimit.ok || !ipLimit.ok) {
    const retryAfter = Math.max(
      userLimit.retryAfterSeconds,
      ipLimit.retryAfterSeconds,
    );
    return NextResponse.json(
      { error: "Zu viele Synchronisationsanfragen." },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = syncBatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Validierung fehlgeschlagen.",
      },
      { status: 422 },
    );
  }

  try {
    const results = await applySyncChanges(user.id, id, parsed.data.changes);
    if (!results) {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    const applied = results.filter((entry) => entry.result === "applied").length;
    const conflicts = results.filter((entry) => entry.result === "conflict").length;
    const rejected = results.filter((entry) => entry.result === "rejected").length;
    return NextResponse.json({ results, applied, conflicts, rejected });
  } catch (cause) {
    console.error("shopping sync failed", cause);
    return NextResponse.json(
      { error: "Synchronisation fehlgeschlagen." },
      { status: 500 },
    );
  }
}
