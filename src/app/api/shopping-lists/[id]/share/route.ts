import { NextResponse } from "next/server";
import { requireSessionUser } from "@/server/auth/session";
import { shareToggleSchema } from "@/lib/validation/shopping-share";
import { setShareEnabled } from "@/server/shopping/service";

/**
 * M4 AP9: Share-Link einer Einkaufsliste aktivieren oder deaktivieren.
 * Der Token berechtigt ausschließlich zum Lesen (Nur-Leseansicht).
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

  const parsed = shareToggleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "enabled muss ein Wahrheitswert sein." },
      { status: 422 },
    );
  }

  try {
    const result = await setShareEnabled(user.id, id, parsed.data.enabled);
    if (!result) {
      return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (cause) {
    console.error("share toggle failed", cause);
    return NextResponse.json(
      { error: "Share-Link konnte nicht geändert werden." },
      { status: 500 },
    );
  }
}
