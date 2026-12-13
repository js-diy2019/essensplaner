import { NextResponse } from "next/server";

/**
 * Einheitliches JSON-Fehlerformat für alle API-Endpunkte:
 * { error: { code, message, fields? } }
 */
export function apiError(
  status: number,
  code: string,
  message: string,
  fields?: Record<string, string[]>,
) {
  return NextResponse.json(
    { error: { code, message, ...(fields ? { fields } : {}) } },
    { status },
  );
}

export function apiJson<T>(body: T, status = 200) {
  return NextResponse.json(body, { status });
}
