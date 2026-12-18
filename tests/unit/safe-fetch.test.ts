import { execSync } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertPublicAddress,
  safeFetchHtml,
  validateImportUrl,
} from "@/server/import/safe-fetch";
import { ImportError } from "@/server/import/types";

/**
 * Sicherheits- und Fetcher-Tests (M2).
 *
 * Statisch: URL-Validierung und Adress-Prüfung (SSRF-Tabelle) ohne Netzwerk.
 * Dynamisch: lokaler Testserver auf 192.0.3.1 (TEST-NET-3, „öffentliche“
 * Adresse auf loopback), damit die Prod-Policy (kein allowPrivate) echte
 * Verbindungen zulässt. Redirect-, Timeout-, Größen- und Header-Fälle
 * laufen damit unter identischen Sicherheitsregeln wie im Produktivbetrieb.
 */

const TEST_IP = "192.0.3.1";
const TEST_PORT = 4321;
const BASE = `http://${TEST_IP}:${TEST_PORT}`;

let serverAvailable = false;
let server: ReturnType<typeof createServer> | null = null;
let recordedHeaders: Record<string, string | string[] | undefined> = {};

function ensureTestIp(): boolean {
  try {
    const current = execSync("ip -4 addr show lo", { encoding: "utf8" });
    if (current.includes(TEST_IP)) return true;
  } catch {
    // ip-Befehl nicht verfügbar – unten sudo-Versuch
  }
  try {
    execSync(`sudo -n ip addr add ${TEST_IP}/32 dev lo`, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  recordedHeaders = { ...req.headers };
  const url = req.url ?? "/";

  if (url === "/ok" || url === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!DOCTYPE html><html><body>OK-Seite</body></html>");
    return;
  }

  const chainMatch = /^\/n\/(\d+)$/.exec(url);
  if (chainMatch) {
    const step = Number(chainMatch[1]);
    if (step >= 6) {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body>Ende der Kette</body></html>");
    } else {
      res.writeHead(302, { Location: `/n/${step + 1}` });
      res.end();
    }
    return;
  }

  if (url === "/to-internal") {
    res.writeHead(302, { Location: "http://127.0.0.1:9/intern" });
    res.end();
    return;
  }

  if (url === "/to-file") {
    res.writeHead(302, { Location: "file:///etc/passwd" });
    res.end();
    return;
  }

  if (url === "/to-relative") {
    res.writeHead(302, { Location: "/ok" });
    res.end();
    return;
  }

  if (url === "/pdf") {
    res.writeHead(200, { "Content-Type": "application/pdf" });
    res.end("%PDF-1.4 fake");
    return;
  }

  if (url === "/no-ct") {
    res.writeHead(200, {});
    res.end("<html><body>ohne Content-Type</body></html>");
    return;
  }

  if (url === "/declared-huge") {
    // Content-Length prüfen, ohne den Body zu lesen.
    res.writeHead(200, {
      "Content-Type": "text/html",
      "Content-Length": String(8 * 1024 * 1024),
    });
    res.write("<html>");
    res.on("error", () => undefined);
    return;
  }

  if (url === "/stream-huge") {
    res.writeHead(200, { "Content-Type": "text/html" });
    const chunk = "x".repeat(64 * 1024);
    for (let i = 0; i < 8; i += 1) {
      res.write(chunk);
    }
    res.end("</html>");
    return;
  }

  if (url === "/slow") {
    // Antwortet erst nach 5 s – für den Timeout-Test.
    const timer = setTimeout(() => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body>zu spät</body></html>");
    }, 5_000);
    res.on("close", () => clearTimeout(timer));
    return;
  }

  res.writeHead(404, { "Content-Type": "text/html" });
  res.end("<html><body>nicht gefunden</body></html>");
}

beforeAll(async () => {
  if (!ensureTestIp()) {
    throw new Error(
      `Test-IP ${TEST_IP} konnte nicht eingerichtet werden (sudo/ip nötig).`,
    );
  }
  server = createServer(handle);
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(TEST_PORT, TEST_IP, () => resolve());
  });
  serverAvailable = true;
});

afterAll(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
});

describe("validateImportUrl (statisch, ohne Netzwerk)", () => {
  it("akzeptiert gültige HTTP(S)-URLs", () => {
    expect(validateImportUrl("https://example.com/rezept").hostname).toBe(
      "example.com",
    );
    expect(validateImportUrl("  http://example.com/a  ").hostname).toBe(
      "example.com",
    );
  });

  const invalid: Array<[string, string]> = [
    ["", "INVALID_URL"],
    ["keine URL", "INVALID_URL"],
    ["https://", "INVALID_URL"],
    ["ftp://example.com/datei", "URL_NOT_ALLOWED"],
    ["file:///etc/passwd", "URL_NOT_ALLOWED"],
    ["javascript:alert(1)", "URL_NOT_ALLOWED"],
    ["http://user:pass@example.com/", "URL_NOT_ALLOWED"],
    ["http://127.0.0.1/", "URL_NOT_ALLOWED"],
    // "localhost" (Hostname) wird beim DNS-Auflösungsschritt geblockt –
    // eigener Test unter „DNS-Rebinding-Schutz“.
    ["http://10.0.0.8/rezept", "URL_NOT_ALLOWED"],
    ["http://192.168.1.1/", "URL_NOT_ALLOWED"],
    ["http://172.16.0.1/", "URL_NOT_ALLOWED"],
    ["http://169.254.169.254/latest/meta-data/", "URL_NOT_ALLOWED"],
    ["http://[::1]/", "URL_NOT_ALLOWED"],
    ["http://[fd00::1]/", "URL_NOT_ALLOWED"],
    ["http://[fe80::1]/", "URL_NOT_ALLOWED"],
    ["metadata.google.internal/", "INVALID_URL"],
    ["http://metadata.google.internal/", "URL_NOT_ALLOWED"],
  ];

  for (const [input, code] of invalid) {
    it(`lehnt "${input}" mit ${code} ab`, () => {
      try {
        validateImportUrl(input);
        expect.unreachable(`"${input}" hätte abgelehnt werden müssen`);
      } catch (error) {
        expect(error).toBeInstanceOf(ImportError);
        expect((error as ImportError).code).toBe(code);
      }
    });
  }
});

describe("assertPublicAddress (SSRF-Tabelle)", () => {
  const blocked = [
    "127.0.0.1",
    "127.1.2.3",
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "169.254.169.254",
    "172.20.0.1",
    "192.168.0.1",
    "192.0.2.55",
    "198.18.0.1",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fec0::1",
    "ff02::1",
    "2001:db8::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "::10.0.0.1",
    "64:ff9b::7f00:1",
  ];

  for (const address of blocked) {
    it(`blockt ${address}`, () => {
      expect(() => assertPublicAddress(address)).toThrow(ImportError);
      try {
        assertPublicAddress(address);
      } catch (error) {
        expect((error as ImportError).code).toBe("URL_NOT_ALLOWED");
      }
    });
  }

  const allowed = [
    "93.184.216.34",
    "192.0.3.1",
    "1.1.1.1",
    "8.8.8.8",
    "2001:4860:4860::8888",
    "2606:4700:4700::1111",
    "::ffff:93.184.216.34",
  ];

  for (const address of allowed) {
    it(`erlaubt ${address}`, () => {
      expect(() => assertPublicAddress(address)).not.toThrow();
    });
  }
});

describe("safeFetchHtml – DNS-Rebinding-Schutz", () => {
  it("blockt Hostnamen, die auf interne Adressen auflösen", async () => {
    await expect(
      safeFetchHtml("http://intern.test/rezept", {
        lookup: async () => [{ address: "10.0.0.7", family: 4 }],
      }),
    ).rejects.toMatchObject({ code: "URL_NOT_ALLOWED" });
  });

  it("blockt localhost über die echte Auflösung", async () => {
    await expect(safeFetchHtml("http://localhost/")).rejects.toMatchObject({
      code: "URL_NOT_ALLOWED",
    });
  });

  it("verwendet für die Verbindung genau die geprüften Adressen", async () => {
    const seen: string[] = [];
    await expect(
      safeFetchHtml("http://gemischt.test/", {
        lookup: async (hostname) => {
          seen.push(hostname);
          return [
            { address: "93.184.216.34", family: 4 },
            { address: "127.0.0.1", family: 4 },
          ];
        },
      }),
    ).rejects.toBeInstanceOf(ImportError);
    // Auch EINE interne Adresse in der Antwort reicht zum Blockieren.
    expect(seen).toEqual(["gemischt.test"]);
  });
});

describe("safeFetchHtml – lokaler Testserver (Prod-Policy)", () => {
  it("ruft eine Seite ab und liefert HTML samt End-URL", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    const page = await safeFetchHtml(`${BASE}/ok`);
    expect(page.html).toContain("OK-Seite");
    expect(page.finalUrl).toBe(`${BASE}/ok`);
  });

  it("sendet keine Cookies oder Authentifizierungsheader", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    recordedHeaders = {};
    await safeFetchHtml(`${BASE}/ok`);
    expect(recordedHeaders.cookie).toBeUndefined();
    expect(recordedHeaders.authorization).toBeUndefined();
    expect(recordedHeaders["user-agent"]).toBe("EssensplanerImport/1.0");
  });

  it("folgt einer begrenzten Redirect-Kette und löst relative Ziele auf", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    const page = await safeFetchHtml(`${BASE}/n/1`, { maxRedirects: 6 });
    expect(page.finalUrl).toBe(`${BASE}/n/6`);
    expect(page.html).toContain("Ende der Kette");

    const relative = await safeFetchHtml(`${BASE}/to-relative`);
    expect(relative.finalUrl).toBe(`${BASE}/ok`);
  });

  it("bricht bei zu vielen Redirects kontrolliert ab", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    await expect(
      safeFetchHtml(`${BASE}/n/1`, { maxRedirects: 3 }),
    ).rejects.toMatchObject({ code: "FETCH_FAILED" });
  });

  it("prüft jedes Redirect-Ziel: intern → blockiert", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    await expect(safeFetchHtml(`${BASE}/to-internal`)).rejects.toMatchObject({
      code: "URL_NOT_ALLOWED",
    });
  });

  it("prüft jedes Redirect-Ziel: nicht-HTTP-Protokoll → blockiert", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    await expect(safeFetchHtml(`${BASE}/to-file`)).rejects.toMatchObject({
      code: "URL_NOT_ALLOWED",
    });
  });

  it("begrenzt die Antwortgröße über Content-Length", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    await expect(safeFetchHtml(`${BASE}/declared-huge`)).rejects.toMatchObject({
      code: "FETCH_TOO_LARGE",
    });
  });

  it("bricht zu große gestreamte Antworten ab", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    await expect(
      safeFetchHtml(`${BASE}/stream-huge`, { maxBytes: 128 * 1024 }),
    ).rejects.toMatchObject({ code: "FETCH_TOO_LARGE" });
  });

  it("behandelt langsame Antworten als Timeout", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    await expect(
      safeFetchHtml(`${BASE}/slow`, { timeoutMs: 400 }),
    ).rejects.toMatchObject({ code: "FETCH_TIMEOUT" });
  });

  it("lehnt Nicht-HTML-Inhalte ab", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    await expect(safeFetchHtml(`${BASE}/pdf`)).rejects.toMatchObject({
      code: "UNSUPPORTED_CONTENT_TYPE",
    });
    await expect(safeFetchHtml(`${BASE}/no-ct`)).rejects.toMatchObject({
      code: "UNSUPPORTED_CONTENT_TYPE",
    });
  });

  it("mappt HTTP-Fehlerstatus auf FETCH_FAILED", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    await expect(safeFetchHtml(`${BASE}/gibt-es-nicht`)).rejects.toMatchObject({
      code: "FETCH_FAILED",
    });
  });

  it("mappt Netzwerkfehler kontrolliert (geschlossener Port)", async (ctx) => {
    if (!serverAvailable) return ctx.skip();
    await expect(
      safeFetchHtml(`http://${TEST_IP}:9/`),
    ).rejects.toMatchObject({ code: "FETCH_FAILED" });
  });
});
