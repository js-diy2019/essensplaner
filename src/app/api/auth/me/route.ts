import { NextResponse } from "next/server";
import { requireSessionUser } from "@/server/auth/session";

/** M5 AP5: Minimale Session-Information für den Client (nur userId). */
export async function GET() {
  try {
    const user = await requireSessionUser();
    return NextResponse.json({ userId: user.id });
  } catch {
    return NextResponse.json({ error: "Nicht authentifiziert." }, { status: 401 });
  }
}
