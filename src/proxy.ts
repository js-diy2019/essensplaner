import { NextResponse, type NextRequest } from "next/server";
import { clientIp, envLimit, rateLimit } from "@/server/auth/rate-limit";

/**
 * Rate-Limit für Login-Versuche: Auth.js bearbeitet den Login selbst,
 * deshalb fängt der Proxy die POSTs an /api/auth/callback/* ab.
 * Prozesslokaler Limiter (eine Instanz) genügt für M1.
 */
/** M5 AP6: Security-Header für alle Antworten (lokal und hinter Caddy). */
function applySecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      // M5: Verbindungen ausschließlich zur eigenen Domain (kein externes API).
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; "),
  );
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return response;
}

/**
 * M5 AP6: CSRF-Grundsicherung neben SameSite-Cookies – schreibende
 * API-Methoden verlangen, dass ein gesetzter Origin-Header zur eigenen
 * Domain passt (Browser-Cross-Site-Requests setzen diesen immer).
 * Ohne Origin (Curl, Server-intern) wird kein Schutz benötigt.
 */
function originRejected(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const expected = request.nextUrl.origin;
    return origin !== expected;
  } catch {
    return true;
  }
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // M5 AP6: Origin-Check für schreibende API-Methoden ( CSRF ).
  if (
    pathname.startsWith("/api/") &&
    !pathname.startsWith("/api/auth/") &&
    ["POST", "PUT", "PATCH", "DELETE"].includes(request.method) &&
    originRejected(request)
  ) {
    return applySecurityHeaders(
      NextResponse.json(
        { error: "Ungültige Herkunft (CSRF-Schutz)." },
        { status: 403 },
      ),
    );
  }

  if (
    request.method === "POST" &&
    (pathname.startsWith("/api/auth/callback/") ||
      pathname.startsWith("/api/auth/signin/"))
  ) {
    const ip = clientIp(request.headers);
    const limit = rateLimit(`login:${ip}`, {
      limit: envLimit("LOGIN_RATE_LIMIT", 10),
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
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: [
    "/api/auth/callback/:path*",
    "/api/auth/signin/:path*",
    "/(.*)",
  ],
};
