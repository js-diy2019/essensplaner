import { NextResponse } from "next/server";

/**
 * GET /api/health – öffentlicher Healthcheck ohne vertrauliche Informationen.
 */
export async function GET() {
  return NextResponse.json({ status: "ok" });
}
