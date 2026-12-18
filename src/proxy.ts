import { NextResponse, type NextRequest } from "next/server";
import { clientIp, envLimit, rateLimit } from "@/server/auth/rate-limit";

/**
 * Rate-Limit für Login-Versuche: Auth.js bearbeitet den Login selbst,
 * deshalb fängt der Proxy die POSTs an /api/auth/callback/* ab.
 * Prozesslokaler Limiter (eine Instanz) genügt für M1.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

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

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/auth/callback/:path*", "/api/auth/signin/:path*"],
};
