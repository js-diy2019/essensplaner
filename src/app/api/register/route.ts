import { NextResponse } from "next/server";
import { registerUser } from "@/server/auth/register";
import { clientIp, envLimit, rateLimit } from "@/server/auth/rate-limit";
import { registrationEnabled } from "@/server/env";

/**
 * POST /api/register – öffentliche Registrierung (abschaltbar über
 * REGISTRATION_ENABLED). Rate-limited pro IP.
 */
export async function POST(request: Request) {
  if (!registrationEnabled()) {
    return errorResponse(
      403,
      "REGISTRATION_DISABLED",
      "Die Registrierung ist derzeit deaktiviert.",
    );
  }

  const ip = clientIp(request.headers);
  const limit = rateLimit(`register:${ip}`, {
    limit: envLimit("REGISTER_RATE_LIMIT", 5),
    windowMs: 60_000,
  });
  if (!limit.ok) {
    return NextResponse.json(
      {
        error: {
          code: "RATE_LIMITED",
          message: "Zu viele Versuche. Bitte warte einen Moment.",
        },
      },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "INVALID_JSON", "Ungültige Anfrage.");
  }

  const result = await registerUser(body);
  if (result.ok) {
    return NextResponse.json({ ok: true, userId: result.userId }, { status: 201 });
  }

  switch (result.code) {
    case "VALIDATION_ERROR":
      return NextResponse.json(
        {
          error: {
            code: result.code,
            message: "Bitte prüfe die Eingaben.",
            fields: result.fields,
          },
        },
        { status: 422 },
      );
    case "EMAIL_TAKEN":
      return errorResponse(
        409,
        "EMAIL_TAKEN",
        "Für diese E-Mail-Adresse besteht bereits ein Konto.",
      );
    case "REGISTRATION_DISABLED":
      return errorResponse(
        403,
        "REGISTRATION_DISABLED",
        "Die Registrierung ist derzeit deaktiviert.",
      );
    default:
      return errorResponse(
        500,
        "INTERNAL_ERROR",
        "Registrierung konnte nicht abgeschlossen werden.",
      );
  }
}

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}
