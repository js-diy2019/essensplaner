/**
 * Einfacher prozesslokaler Rate-Limiter (in-memory Map).
 *
 * M1 läuft mit genau einer App-Instanz, daher reicht ein limiter pro Prozess.
 * Keys sind z. B. "login:<ip>" oder "register:<ip>".
 */
export type RateLimitResult = {
  ok: boolean;
  /** Sekunden bis zur nächsten erlaubten Anfrage (wenn ok = false). */
  retryAfterSeconds: number;
  remaining: number;
};

type Bucket = {
  count: number;
  resetAt: number;
};

const buckets = new Map<string, Bucket>();

export type RateLimitOptions = {
  /** Maximal erlaubte Anfragen im Fenster. */
  limit: number;
  /** Fensterbreite in Millisekunden. */
  windowMs: number;
};

export function rateLimit(
  key: string,
  { limit, windowMs }: RateLimitOptions,
): RateLimitResult {
  const now = Date.now();

  // Gelegentlich ablaufende Einträge aufräumen, damit die Map nicht wächst.
  if (buckets.size > 10_000) {
    for (const [k, b] of buckets) {
      if (b.resetAt <= now) buckets.delete(k);
    }
  }

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSeconds: 0, remaining: limit - 1 };
  }

  if (bucket.count >= limit) {
    return {
      ok: false,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((bucket.resetAt - now) / 1000),
      ),
      remaining: 0,
    };
  }

  bucket.count += 1;
  return {
    ok: true,
    retryAfterSeconds: 0,
    remaining: limit - bucket.count,
  };
}

/** Nur für Tests: Zustand zurücksetzen. */
export function resetRateLimits(): void {
  buckets.clear();
}

/**
 * Limit aus Umgebungsvariable lesen (für Tests/CI anpassbar),
 * sonst Fallback.
 */
export function envLimit(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

/** Client-IP hinter Caddy ermitteln (niemals vertraulich loggen). */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  return "unknown";
}
