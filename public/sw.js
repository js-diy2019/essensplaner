/*
 * M5 AP1: Service Worker des Essensplaners.
 *
 * Strategien (Übersicht, siehe README „PWA & Offline“):
 * - App-Shell (HTML, Icons, Manifest): beim Installieren vorgeladen;
 *   Navigations-Requests network-first mit Cache-Fallback (offline).
 * - /_next/static + lokale Medien: cache-first (hash-stabil), begrenzt.
 * - Einkaufslisten-API (GET): network-first mit Cache-Fallback – nur
 *   diese API ist offline lesbar.
 * - Nie gecacht: /api/health, /api/auth* (Session), /api/recipes/import*
 *   (fremde Inhalte), alle Nicht-GET-Requests und fremde Origins.
 *
 * Versionierung: VERSION als Quelltext-Änderung löst den Update-Flow aus;
 * beim Activate werden alle Caches gelöscht, die nicht zum aktuellen
 * Versionssatz gehören. Nutzer sehen „Neue Version verfügbar – neu laden“.
 */
"use strict";

const VERSION = "v1";
const CACHES = {
  shell: `essensplaner-shell-${VERSION}`,
  api: `essensplaner-api-${VERSION}`,
  runtime: `essensplaner-runtime-${VERSION}`,
};
const SHELL_ASSETS = [
  "/",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
];
/** Cache-Obergrenzen (Einträge); älteste Einträge werden verworfen. */
const LIMITS = { shell: 20, api: 6, runtime: 40 };

/** Aufräumen: älteste Einträge bis unter die Obergrenze behalten. */
async function trimCache(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > max) {
    const excess = keys.slice(0, keys.length - max);
    await Promise.all(excess.map((key) => cache.delete(key)));
  }
}

async function match(cacheName, request) {
  const cache = await caches.open(cacheName);
  return cache.match(request);
}

async function put(cacheName, request, response) {
  const cache = await caches.open(cacheName);
  await cache.put(request, response);
}

/** Network-first: frische Daten, bei Offline Cache-Fallback, sonst 503. */
async function networkFirst(request, cacheName, offlineBody, limit) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      await put(cacheName, request, response.clone());
      await trimCache(cacheName, limit);
    }
    return response;
  } catch (error) {
    const cached = await match(cacheName, request);
    if (cached) return cached;
    if (offlineBody) return offlineBody();
    throw error;
  }
}

/** Cache-first für hash-stabile statische Assets. */
async function cacheFirst(request, cacheName, limit) {
  const cached = await match(cacheName, request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    await put(cacheName, request, response.clone());
    await trimCache(cacheName, limit);
  }
  return response;
}

function offlineJson() {
  return new Response(
    JSON.stringify({ error: "Keine Verbindung.", offline: true }),
    {
      status: 503,
      headers: { "content-type": "application/json", "x-offline": "1" },
    },
  );
}

function offlineHtml() {
  return new Response(
    "<!doctype html><html lang=\"de\"><head><meta charset=\"utf-8\">" +
      "<title>Offline</title></head><body>" +
      "<p>Keine Verbindung. Bitte später erneut versuchen.</p>" +
      "</body></html>",
    { status: 503, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

function isLocalMedia(path) {
  return (
    path.startsWith("/_next/static/") ||
    /\.(?:png|svg|ico|webmanifest|css|js|woff2?|txt)$/.test(path)
  );
}

/** Navigations-Requests: network-first, Cache-Fallback für offline. */
async function navigateNetworkFirst(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      await put(CACHES.runtime, request, response.clone());
      await trimCache(CACHES.runtime, LIMITS.runtime);
    }
    return response;
  } catch (error) {
    const cached = await match(CACHES.runtime, request);
    if (cached) return cached;
    const shell = await match(CACHES.shell, "/");
    if (shell) return shell;
    // Letzter Fallback: verständliche Offline-Seite statt Stacktrace:
    void error;
    return offlineHtml();
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHES.shell);
      await Promise.all(
        SHELL_ASSETS.map(async (url) => {
          const response = await fetch(url, { cache: "reload" });
          if (response && response.ok) await cache.put(url, response);
        }),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Nur die Caches der aktuellen Version bleiben erhalten:
      const keep = new Set(Object.values(CACHES));
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => !keep.has(name)).map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Nur GET ist cachable; alles andere läuft normal durch:
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Fremde Inhalte (andere Origins) nie cachen:
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;

  // Healthcheck, Session und Import-Vorschauen nie cachen:
  if (path === "/api/health") return;
  if (path.startsWith("/api/auth")) return;
  if (path.startsWith("/api/recipes/import")) return;

  // Einkaufslisten-API: network-first mit Cache-Fallback (offline lesbar):
  if (
    path.startsWith("/api/shopping-lists") ||
    path.startsWith("/api/shared/shopping-lists")
  ) {
    event.respondWith(
      networkFirst(request, CACHES.api, offlineJson, LIMITS.api),
    );
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(navigateNetworkFirst(request));
    return;
  }

  if (isLocalMedia(path)) {
    event.respondWith(cacheFirst(request, CACHES.runtime, LIMITS.runtime));
    return;
  }

  // Übrige GETs (z. B. /api/recipes): network only.
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (data.type === "CLEAR_CACHES") {
    // Beim Logout: alle Caches löschen (auch personenbezogene API-Antworten).
    event.waitUntil(
      (async () => {
        const names = await caches.keys();
        await Promise.all(names.map((name) => caches.delete(name)));
        if (event.source && "postMessage" in event.source) {
          event.source.postMessage({ type: "CACHES_CLEARED" });
        }
      })(),
    );
  }
});
