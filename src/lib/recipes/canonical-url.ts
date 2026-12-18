/**
 * Zentrale Kanonisierung von Rezept-Quell-URLs (M3, Duplikaterkennung).
 *
 * Rein und ohne Seiteneffekte: kein Netzwerk, keine Redirect-Auflösung.
 * Die Form dient ausschließlich zum Vergleich – die Original-URL
 * (`recipes.source_url`) bleibt unangetastet.
 *
 * Regeln:
 * - trimmen und mit `URL` parsen; nur http/https
 * - Schema und Host normalisieren (Host lowercase, Standardports entfallen
 *   bereits durch `URL`)
 * - Fragment (`#...`) entfernen
 * - verbreitete Tracking-Parameter (`utm_*`, `fbclid`, `gclid`) entfernen,
 *   alle übrigen Query-Parameter in Originalreihenfolge und -schreibweise
 *   (Kodierung kanonisch rekodiert) erhalten
 * - einen abschließenden Slash am Pfad entfernen (Wurzel bleibt leer),
 *   damit `/rezept` und `/rezept/` vergleichbar sind
 */

const TRACKING_PARAMS = new Set(["fbclid", "gclid"]);

function isTrackingParam(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith("utm_") || TRACKING_PARAMS.has(lower);
}

/**
 * Liefert die kanonische Vergleichsform oder `null`, wenn die Eingabe
 * keine gültige HTTP(S)-URL ist.
 */
export function canonicalizeSourceUrl(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  // `URL` liefert den Host bereits lowercase; Standardports (80/443) sind
  // im `.port`-Feld bereits leer.
  const host = url.hostname.toLowerCase();
  const port = url.port !== "" ? `:${url.port}` : "";

  let pathname = url.pathname;
  if (pathname.endsWith("/") && pathname.length > 1) {
    pathname = pathname.slice(0, -1);
  }
  if (pathname === "/") {
    pathname = "";
  }

  // Query-Parameter in Originalreihenfolge, ohne Tracking.
  const parts: string[] = [];
  url.searchParams.forEach((value, key) => {
    if (isTrackingParam(key)) return;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  });
  const query = parts.length > 0 ? `?${parts.join("&")}` : "";

  return `${url.protocol}//${host}${port}${pathname}${query}`;
}
