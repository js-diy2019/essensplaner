import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

/**
 * M5 AP1: Service-Worker-Cache-Strategien und Manifest – ohne Browser,
 * der SW-Quelltext läuft in einer vm-Sandbox mit Mocks für caches/fetch.
 */

const ROOT = path.resolve(__dirname, "../..");
const swSource = readFileSync(path.join(ROOT, "public/sw.js"), "utf8");

type Listener = (event: MockEvent) => void;

interface MockEvent {
  request?: { url: string; method: string; mode: string };
  waitUntil?: (promise: Promise<unknown>) => void;
  respondWith?: (promise: Promise<Response>) => void;
  source?: { postMessage: (message: unknown) => void };
  data?: unknown;
  _wait?: Promise<unknown>;
  _responded?: Promise<Response>;
}

function keyOf(request: unknown): string {
  if (typeof request === "string") return request;
  return (request as { url: string }).url;
}

function createEnv(fetchImpl: (url: string) => Promise<Response>) {
  const store = new Map<string, Map<string, Response>>();
  const fetchCalls: string[] = [];
  const listeners = new Map<string, Listener[]>();
  const skipped: string[] = [];
  const posted: unknown[] = [];

  const caches = {
    async open(name: string) {
      if (!store.has(name)) store.set(name, new Map());
      const bucket = store.get(name)!;
      return {
        async put(request: unknown, response: Response) {
          bucket.set(keyOf(request), response);
        },
        async match(request: unknown) {
          return bucket.get(keyOf(request));
        },
        async keys() {
          return [...bucket.keys()].map((url) => ({ url }));
        },
        async delete(request: unknown) {
          return bucket.delete(keyOf(request));
        },
      };
    },
    async keys() {
      return [...store.keys()];
    },
    async delete(name: string) {
      return store.delete(name);
    },
    async match(request: unknown) {
      for (const bucket of store.values()) {
        const hit = bucket.get(keyOf(request));
        if (hit) return hit;
      }
      return undefined;
    },
  };

  const sandbox: Record<string, unknown> = {
    caches,
    fetch: async (input: unknown) => {
      const url = typeof input === "string" ? input : (input as { url: string }).url;
      fetchCalls.push(url);
      return fetchImpl(url);
    },
    location: {
      origin: "https://example.test",
      protocol: "https:",
      hostname: "example.test",
    },
    Response,
    URL,
    console,
    Promise,
    void: undefined,
    clients: { claim: async () => undefined },
    skipWaiting: async () => {
      skipped.push("skipWaiting");
    },
  };
  sandbox.self = sandbox;
  sandbox.addEventListener = (type: string, fn: Listener) => {
    const list = listeners.get(type) ?? [];
    list.push(fn);
    listeners.set(type, list);
  };

  vm.createContext(sandbox);
  new vm.Script(swSource, { filename: "sw.js" }).runInContext(sandbox);

  async function dispatch(type: string, event: MockEvent = {}): Promise<void> {
    const pending: Promise<unknown>[] = [];
    event.waitUntil = (promise) => {
      pending.push(promise);
    };
    for (const fn of listeners.get(type) ?? []) fn(event);
    await Promise.all(pending);
  }

  function fetchEvent(request: Partial<NonNullable<MockEvent["request"]>> & { url: string }) {
    const event: MockEvent = {
      request: {
        method: "GET",
        mode: "same-origin",
        ...request,
      } as MockEvent["request"],
      respondWith(promise) {
        event._responded = promise;
      },
    };
    return event;
  }

  return { store, fetchCalls, listeners, skipped, posted, caches, dispatch, fetchEvent };
}

function ok(body = "ok"): Response {
  return new Response(body, { status: 200 });
}

describe("Service-Worker Caching (M5 AP1)", () => {
  it("install vorgeladen: App-Shell-Assets liegen im Shell-Cache", async () => {
    const env = createEnv(async () => ok());
    await env.dispatch("install");

    const shell = env.store.get("essensplaner-shell-v1");
    expect(shell).toBeDefined();
    expect([...shell!.keys()].sort()).toEqual(
      [
        "/",
        "/icon-192.png",
        "/icon-512.png",
        "/icon-maskable-512.png",
        "/manifest.webmanifest",
      ].sort(),
    );
  });

  it("activate löscht alle Caches alter Versionen", async () => {
    const env = createEnv(async () => ok());
    // Alte Versionen + fremde Caches vorbefüllen:
    env.store.set("essensplaner-shell-v0", new Map([["/", ok("alt")]]));
    env.store.set("essensplaner-api-v0", new Map());
    env.store.set("unrelated-cache", new Map());
    env.store.set("essensplaner-shell-v1", new Map());

    await env.dispatch("activate");

    expect([...env.store.keys()].sort()).toEqual(["essensplaner-shell-v1"]);
  });

  it("Navigation: network-first mit Cache-Fallback (offline)", async () => {
    let online = true;
    const env = createEnv(async () => {
      if (!online) throw new Error("offline");
      return ok("live");
    });

    // Online: Network-Antwort, gleichzeitig im Cache:
    let event = env.fetchEvent({ url: "https://example.test/shopping-lists", mode: "navigate" });
    await env.dispatch("fetch", event);
    expect(await (await event._responded!).text()).toBe("live");
    const runtime = env.store.get("essensplaner-runtime-v1");
    expect(runtime?.has("https://example.test/shopping-lists")).toBe(true);

    // Offline: Cache-Fallback:
    online = false;
    event = env.fetchEvent({ url: "https://example.test/shopping-lists", mode: "navigate" });
    await env.dispatch("fetch", event);
    expect(await (await event._responded!).text()).toBe("live");
  });

  it("Navigation offline ohne Cache: verständliche Offline-Seite statt Fehler", async () => {
    const env = createEnv(async () => {
      throw new Error("offline");
    });
    const event = env.fetchEvent({ url: "https://example.test/meal-plan", mode: "navigate" });
    await env.dispatch("fetch", event);
    const response = await event._responded!;
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("Keine Verbindung");
  });

  it("Einkaufslisten-API: network-first und Cache-Fallback (offline lesbar)", async () => {
    let online = true;
    const env = createEnv(async () => {
      if (!online) throw new Error("offline");
      return ok('{"list":{"id":"l1"}}');
    });

    const url = "https://example.test/api/shopping-lists/l1";
    let event = env.fetchEvent({ url });
    await env.dispatch("fetch", event);
    expect((await event._responded!).status).toBe(200);
    expect(env.store.get("essensplaner-api-v1")?.has(url)).toBe(true);

    online = false;
    event = env.fetchEvent({ url });
    await env.dispatch("fetch", event);
    const cached = await event._responded!;
    expect(cached.status).toBe(200);
    expect(await cached.json()).toEqual({ list: { id: "l1" } });

    // Unbekannte URL offline: JSON-503 mit Offline-Kennzeichnung:
    event = env.fetchEvent({ url: "https://example.test/api/shopping-lists/x" });
    await env.dispatch("fetch", event);
    const miss = await event._responded!;
    expect(miss.status).toBe(503);
    expect(await miss.json()).toEqual({ error: "Keine Verbindung.", offline: true });
  });

  it("nie cachen: Healthcheck, Session, Import-Vorschau, Nicht-GET, fremde Origins", async () => {
    const env = createEnv(async () => ok());

    const cases = [
      { url: "https://example.test/api/health", method: "GET", mode: "same-origin" },
      { url: "https://example.test/api/auth/session", method: "GET", mode: "same-origin" },
      {
        url: "https://example.test/api/recipes/import/preview",
        method: "GET",
        mode: "same-origin",
      },
      { url: "https://example.test/api/shopping-lists", method: "POST", mode: "cors" },
      { url: "https://evil.example/secret.png", method: "GET", mode: "no-cors" },
    ];
    for (const request of cases) {
      const event = env.fetchEvent(request);
      await env.dispatch("fetch", event);
      expect(event._responded, `passthrough für ${request.url}`).toBeUndefined();
    }
    // Nichts wurde gecacht:
    expect([...env.store.values()].every((bucket) => bucket.size === 0)).toBe(true);
  });

  it("statische Assets: cache-first (zweiter Zugriff ohne Netz)", async () => {
    let online = true;
    const env = createEnv(async () => {
      if (!online) throw new Error("offline");
      return ok("chunk");
    });

    const url = "https://example.test/_next/static/chunks/app.js";
    let event = env.fetchEvent({ url });
    await env.dispatch("fetch", event);
    expect((await event._responded!).status).toBe(200);
    expect(env.fetchCalls).toContain(url);

    online = false;
    const callsBefore = env.fetchCalls.length;
    event = env.fetchEvent({ url });
    await env.dispatch("fetch", event);
    expect((await event._responded!).status).toBe(200);
    expect(env.fetchCalls.length).toBe(callsBefore); // kein Netz-Zugriff
  });

  it("Cache-Obergrenze: älteste Einträge werden verworfen", async () => {
    const env = createEnv(async () => ok("neu"));
    const url = "https://example.test/api/shopping-lists/";
    // API-Limit ist6: sieben verschiedene Listen nacheinander laden:
    for (let i = 0; i < 7; i++) {
      const event = env.fetchEvent({ url: `${url}list-${i}` });
      await env.dispatch("fetch", event);
      await event._responded!;
    }
    const api = env.store.get("essensplaner-api-v1")!;
    expect(api.size).toBe(6);
    expect(api.has(`${url}list-0`)).toBe(false); // ältester Eintrag raus
    expect(api.has(`${url}list-6`)).toBe(true);
  });

  it("message CLEAR_CACHES löscht alle Caches (Logout) und quittiert", async () => {
    const env = createEnv(async () => ok());
    env.store.set("essensplaner-shell-v1", new Map([["/", ok()]]));
    env.store.set("essensplaner-api-v1", new Map([["x", ok()]]));

    let reply: unknown;
    await env.dispatch("message", {
      data: { type: "CLEAR_CACHES" },
      source: { postMessage: (message) => (reply = message) },
    });

    expect([...env.store.keys()]).toEqual([]);
    expect(reply).toEqual({ type: "CACHES_CLEARED" });
  });

  it("message SKIP_WAITING startet den Versionswechsel", async () => {
    const env = createEnv(async () => ok());
    await env.dispatch("message", { data: { type: "SKIP_WAITING" } });
    expect(env.skipped).toContain("skipWaiting");
  });

  it("nur https:/localhost registrierbar ist im SW selbst nicht enthalten (Registrierung prüft)", () => {
    // Der SW selbst enthält keine Registrierungslogik – die Prüfung lebt in
    // sw-register.tsx; hier nur die Versionsangabe als Update-Anker:
    expect(swSource).toMatch(/const VERSION = "v\d+"/);
    expect(swSource).not.toMatch(/authjs|session-token|set-cookie/i);
  });
});

describe("Web-App-Manifest (M5 AP1)", () => {
  const manifestPath = path.join(ROOT, "public/manifest.webmanifest");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    id: string;
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    theme_color: string;
    background_color: string;
    icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
  };

  it("erfüllt die Installierbarkeitskriterien", () => {
    expect(manifest.id).toBe("/");
    expect(manifest.name.length).toBeGreaterThan(0);
    expect(manifest.short_name.length).toBeGreaterThan(0);
    expect(manifest.start_url).toBe("/");
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("liefert 192x192, 512x512 und maskable lokal aus", () => {
    const find = (sizes: string, purpose = "any") =>
      manifest.icons.find(
        (icon) => icon.sizes === sizes && (icon.purpose ?? "any") === purpose,
      );

    const icon192 = find("192x192");
    const icon512 = find("512x512");
    const maskable = find("512x512", "maskable");

    expect(icon192?.type).toBe("image/png");
    expect(icon512?.type).toBe("image/png");
    expect(maskable?.type).toBe("image/png");

    for (const icon of [icon192, icon512, maskable]) {
      expect(icon?.src.startsWith("http")).toBe(false); // keine externen CDNs
      expect(existsSync(path.join(ROOT, "public", icon!.src))).toBe(true);
    }
  });
});
