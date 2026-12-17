/**
 * Abgesicherter HTML-Abruf für den Rezeptimport (M2, SSRF-Schutz).
 *
 * Sicherheitsannahmen:
 * - Nur http/https, keine Zugangsdaten in der URL.
 * - Alle per DNS oder literal gefundenen Zieladressen werden gegen private,
 *   loopback-, link-local-, multicast- und reservierte Bereiche geprüft –
 *   und zwar IN der Verbindungsaufnahme (eigene lookup-Funktion), nicht als
 *   losgelöste Vorabprüfung (Schutz vor DNS-Rebinding).
 * - Redirects werden nie automatisch gefolgt; jedes Ziel wird erneut voll
 *   geprüft (max. IMPORT_MAX_REDIRECTS, Default 3).
 * - Gesamt-Timeout, Stream-Limit (2 MiB, Content-Length nur zusätzlich),
 *   HTML-Content-Type-Pflicht, keine Cookies/Auth-Header.
 * - Rate-Limits pro Benutzer/Host leben in import-service.ts.
 *
 * Für Tests/CI gibt es die Test-only-Markierung IMPORT_ALLOW_PRIVATE_HOSTS
 * (Dokumentation: docs/IMPORT.md). In der Produktion darf sie nie gesetzt
 * werden – der Compose-Stack kennt sie nicht.
 */
import { lookup as dnsLookupCb } from "node:dns";
import ipaddr from "ipaddr.js";
import { Agent, fetch as undiciFetch } from "undici";

/** Antworttyp von undici's fetch (kompatibel, aber nicht identisch mit DOM). */
type FetchResponse = Awaited<ReturnType<typeof undiciFetch>>;
import { ImportError } from "./types";

export type FetchedPage = {
  html: string;
  /** Endgültige URL nach Redirects – Grundlage für Quelle/Quellenname. */
  finalUrl: string;
};

export type ResolvedAddress = { address: string; family: number };

/** Nur für Tests injizierbar: löst Hostnamen auf (Standard: echtes DNS). */
export type LookupFn = (hostname: string) => Promise<ResolvedAddress[]>;

export type SafeFetchOptions = {
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  /** NUR TESTS: erlaubt private Ziele (SSRF-Schutz aus). */
  allowPrivateHosts?: boolean;
  /** NUR TESTS: eigene DNS-Auflösung (z. B. interne Hostnames simulieren). */
  lookup?: LookupFn;
};

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_REDIRECTS = 3;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB
const MAX_URL_LENGTH = 2_048;

/** Hostnamen, die auch dann blockiert werden, wenn DNS-Ausfälle sie verbergen. */
const BLOCKED_HOSTNAMES = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "instance-data.ec2.internal",
]);

/**
 * Zusätzliche Sperrbereiche über ipaddr.js' range() hinaus (Belt & Suspenders:
 * die range()-Abdeckung von ipaddr.js wird in den Unit-Tests verifiziert).
 */
const DENIED_CIDRS_V4 = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
] as const;

const DENIED_CIDRS_V6 = [
  "::/128",
  "::1/128",
  "64:ff9b::/96", // NAT64 (könnte private IPv4-Ziele abbilden)
  "64:ff9b:1::/48",
  "100::/64",
  "2001:db8::/32",
  "fc00::/7",
  "fe80::/10",
  "fec0::/10",
  "ff00::/8",
] as const;

const DENIED_V4 = DENIED_CIDRS_V4.map((cidr) => ipaddr.parseCIDR(cidr));
const DENIED_V6 = DENIED_CIDRS_V6.map((cidr) => ipaddr.parseCIDR(cidr));

function notAllowed(): ImportError {
  return new ImportError(
    "URL_NOT_ALLOWED",
    "Diese Adresse darf vom Server nicht abgerufen werden.",
  );
}

/**
 * Prüft eine Zieladresse (IPv4 oder IPv6, inkl. eingebetteter IPv4) und
 * wirft URL_NOT_ALLOWED für alles außer öffentlichem Unicast.
 */
export function assertPublicAddress(address: string): void {
  let addr: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    addr = ipaddr.parse(address.replace(/^\[|\]$/g, ""));
  } catch {
    throw notAllowed();
  }

  if (addr.kind() === "ipv6") {
    const v6 = addr as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) {
      addr = v6.toIPv4Address();
    } else {
      const bytes = v6.toByteArray();
      const isIpv4Compatible =
        bytes.slice(0, 10).every((b) => b === 0) &&
        !(bytes[10] === 0xff && bytes[11] === 0xff) &&
        bytes.slice(12).some((b) => b !== 0);
      if (isIpv4Compatible) {
        // "::a.b.c.d" (veraltet, bildet aber private IPv4-Ziele ab)
        addr = ipaddr.parse(bytes.slice(12).join("."));
      } else {
        if (v6.range() !== "unicast") throw notAllowed();
        if (DENIED_V6.some(([net, prefix]) => v6.match(net, prefix))) {
          throw notAllowed();
        }
        return;
      }
    }
  }

  const v4 = addr as ipaddr.IPv4;
  if (v4.range() !== "unicast") throw notAllowed();
  if (DENIED_V4.some(([net, prefix]) => v4.match(net, prefix))) {
    throw notAllowed();
  }
}

/** Validiert die vom Benutzer angegebene URL (Syntax + frühe Policy-Prüfung). */
export function validateImportUrl(
  rawUrl: string,
  opts: { allowPrivateHosts?: boolean } = {},
): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) {
    throw new ImportError("INVALID_URL", "Die URL ist ungültig.");
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ImportError("INVALID_URL", "Die URL ist ungültig.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ImportError(
      "URL_NOT_ALLOWED",
      "Nur HTTP- und HTTPS-Adressen sind erlaubt.",
    );
  }
  if (url.username || url.password) {
    throw new ImportError(
      "URL_NOT_ALLOWED",
      "URLs mit Zugangsdaten sind nicht erlaubt.",
    );
  }
  if (!url.hostname) {
    throw new ImportError("INVALID_URL", "Die URL ist ungültig.");
  }
  if (BLOCKED_HOSTNAMES.has(url.hostname.toLowerCase())) {
    throw notAllowed();
  }

  // Literal-IPs sofort prüfen; Hostnamen werden bei der Verbindungsaufnahme
  // in der lookup-Funktion geprüft (Rebinding-Schutz).
  if (!isPrivateHostsAllowed(opts.allowPrivateHosts) && isIpLiteral(url.hostname)) {
    assertPublicAddress(url.hostname);
  }
  return url;
}

function isIpLiteral(hostname: string): boolean {
  // "1.2.3.4" sowie IPv6 mit Klammern wie "[::1]" (WHATWG-URL-Form).
  return ipaddr.isValid(hostname.replace(/^\[|\]$/g, ""));
}

function lookupAll(hostname: string): Promise<ResolvedAddress[]> {
  return new Promise((resolve, reject) => {
    dnsLookupCb(
      hostname,
      { all: true, verbatim: true },
      (err, addresses) => {
        if (err) reject(err);
        else resolve(addresses as ResolvedAddress[]);
      },
    );
  });
}

/** Baut die für die tatsächliche Verbindung genutzte, prüfende lookup-Funktion. */
function makeSafeLookup(opts: SafeFetchOptions) {
  const allowPrivate = opts.allowPrivateHosts === true;
  return (
    hostname: string,
    options: { all?: boolean },
    callback: (
      err: NodeJS.ErrnoException | null,
      address?: string | ResolvedAddress[],
      family?: number,
    ) => void,
  ) => {
    void (async () => {
      const addresses = opts.lookup
        ? await opts.lookup(hostname)
        : await lookupAll(hostname);
      if (addresses.length === 0) {
        throw Object.assign(new Error(`ENOTFOUND ${hostname}`), {
          code: "ENOTFOUND",
        });
      }
      if (!allowPrivate) {
        for (const entry of addresses) assertPublicAddress(entry.address);
      }
      if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, addresses[0].address, addresses[0].family);
      }
    })().catch((err: NodeJS.ErrnoException) => {
      callback(err);
    });
  };
}

/**
 * Test-only-Schalter: erlaubt private Ziele (SSRF-Schutz aus).
 * Darf in der Produktion nie gesetzt werden – siehe docs/IMPORT.md.
 */
export function isPrivateHostsAllowed(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  return process.env.IMPORT_ALLOW_PRIVATE_HOSTS === "true";
}

function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 ||
    status === 307 || status === 308;
}

function decodeHtml(buffer: Uint8Array, contentType: string | null): string {
  const charsetMatch = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(
    contentType ?? "",
  );
  if (charsetMatch) {
    try {
      return new TextDecoder(charsetMatch[1].toLowerCase()).decode(buffer);
    } catch {
      // unbekannte Charset-Angabe → UTF-8 als Fallback
    }
  }
  return new TextDecoder("utf-8").decode(buffer);
}

function mapNetworkError(err: unknown, signal: AbortSignal): ImportError {
  if (err instanceof ImportError) return err;

  if (signal.aborted) {
    const reason = signal.reason as { name?: string } | undefined;
    if (reason?.name === "TimeoutError") {
      return new ImportError(
        "FETCH_TIMEOUT",
        "Die Seite hat nicht rechtzeitig geantwortet.",
      );
    }
  }

  // Ursachenkette durchsuchen (undici wickelt Fehler in "fetch failed").
  let cause: unknown = err;
  const seen = new Set<unknown>();
  while (cause && typeof cause === "object" && !seen.has(cause)) {
    seen.add(cause);
    if (cause instanceof ImportError) return cause;
    const named = cause as { name?: string };
    if (named.name === "TimeoutError") {
      return new ImportError(
        "FETCH_TIMEOUT",
        "Die Seite hat nicht rechtzeitig geantwortet.",
      );
    }
    cause = (cause as { cause?: unknown }).cause;
  }
  return new ImportError(
    "FETCH_FAILED",
    "Die Seite konnte nicht abgerufen werden.",
  );
}

async function readLimitedBody(
  response: FetchResponse,
  maxBytes: number,
): Promise<Uint8Array> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new ImportError(
        "FETCH_TOO_LARGE",
        "Die Seite ist zu groß.",
      );
    }
  }

  const reader = response.body?.getReader();
  if (!reader) {
    return new Uint8Array();
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ImportError("FETCH_TOO_LARGE", "Die Seite ist zu groß.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Ruft eine URL kontrolliert ab und liefert das HTML samt End-URL.
 * Wirft ImportError mit stabilem Code bei allen Problemen.
 */
export async function safeFetchHtml(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<FetchedPage> {
  const allowPrivate = isPrivateHostsAllowed(options.allowPrivateHosts);
  const timeoutMs = options.timeoutMs ?? envNumber("IMPORT_FETCH_TIMEOUT_MS", DEFAULT_TIMEOUT_MS);
  const maxRedirects = options.maxRedirects ?? envNumber("IMPORT_MAX_REDIRECTS", DEFAULT_MAX_REDIRECTS);
  const maxBytes = options.maxBytes ?? envNumber("IMPORT_MAX_BYTES", DEFAULT_MAX_BYTES);

  // Gesamt-Timeout über alle Redirects und den Body.
  const signal = AbortSignal.timeout(timeoutMs);

  let url = validateImportUrl(rawUrl, { allowPrivateHosts: allowPrivate });
  const agent = new Agent({
    connect: { lookup: makeSafeLookup(options) } as never,
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs,
  });

  try {
    for (let redirects = 0; ; redirects += 1) {
      let response: FetchResponse;
      try {
        response = await undiciFetch(url, {
          // Redirects selbst abarbeiten, damit jedes Ziel neu geprüft wird.
          redirect: "manual",
          signal,
          dispatcher: agent,
          headers: {
            Accept: "text/html,application/xhtml+xml",
            "User-Agent": "EssensplanerImport/1.0",
            // Bewusst keine Cookies, kein Auth, keine weiteren Header.
          },
        });
      } catch (err) {
        throw mapNetworkError(err, signal);
      }

      if (isRedirectStatus(response.status)) {
        const location = response.headers.get("location");
        void response.body?.cancel().catch(() => undefined);
        if (!location) {
          throw new ImportError(
            "FETCH_FAILED",
            "Die Antwort enthält keinen Redirect-Zielort.",
          );
        }
        if (redirects >= maxRedirects) {
          throw new ImportError(
            "FETCH_FAILED",
            `Die Seite hat zu viele Weiterleitungen (max. ${maxRedirects}).`,
          );
        }
        let next: URL;
        try {
          next = new URL(location, url);
        } catch {
          throw new ImportError(
            "INVALID_URL",
            "Ein Weiterleitungsziel ist ungültig.",
          );
        }
        // Vollständige Neuprüfung jedes Redirect-Ziels.
        url = validateImportUrl(next.toString(), {
          allowPrivateHosts: allowPrivate,
        });
        continue;
      }

      if (response.status >= 400) {
        void response.body?.cancel().catch(() => undefined);
        throw new ImportError(
          "FETCH_FAILED",
          `Die Seite antwortet mit Fehlerstatus ${response.status}.`,
        );
      }

      const contentType = response.headers.get("content-type");
      const mediaType = (contentType ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (mediaType !== "text/html" && mediaType !== "application/xhtml+xml") {
        void response.body?.cancel().catch(() => undefined);
        throw new ImportError(
          "UNSUPPORTED_CONTENT_TYPE",
          "Die Antwort ist kein HTML-Dokument.",
        );
      }

      let bytes: Uint8Array;
      try {
        bytes = await readLimitedBody(response, maxBytes);
      } catch (err) {
        throw mapNetworkError(err, signal);
      }

      return {
        html: decodeHtml(bytes, contentType),
        finalUrl: url.toString(),
      };
    }
  } finally {
    void agent.destroy().catch(() => undefined);
  }
}
