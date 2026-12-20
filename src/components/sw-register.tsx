"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { startSyncEngine } from "@/lib/offline/sync-client";

/**
 * M5 AP1: Service-Worker-Registrierung, Update-Hinweis und optionaler
 * Installationshinweis.
 *
 * - Registrierung nur über https: oder localhost (keine fehlerhaften
 *   Versuche über http:).
 * - „Neue Version verfügbar – neu laden“ erscheint erst, wenn eine neue
 *   Version installiert ist und bereitsteht (kein Auto-Reload).
 * - Installationshinweis erscheint nur nach `beforeinstallprompt` und
 *   nie wieder, nachdem er akzeptiert oder verworfen wurde.
 */

const DISMISS_KEY = "pwa-install-dismissed";

function isSecureContextForSw(): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.protocol === "https:") return true;
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

export function SwRegister(): React.JSX.Element | null {
  const [updateReady, setUpdateReady] = useState(false);
  const [installable, setInstallable] = useState(false);
  const [hidden, setHidden] = useState(false);
  const deferredPrompt = useRef<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (!isSecureContextForSw()) return;
    if (!("serviceWorker" in navigator)) return;

    let cancelled = false;

    const register = async () => {
      try {
        const registration = await navigator.serviceWorker.register("/sw.js");

        const watchInstalling = (worker: ServiceWorker | null) => {
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            // „installed“ mit vorhandenem Controller = neue Version wartet:
            if (
              worker.state === "installed" &&
              navigator.serviceWorker.controller &&
              !cancelled
            ) {
              setUpdateReady(true);
            }
          });
        };

        watchInstalling(registration.installing);
        registration.addEventListener("updatefound", () => {
          watchInstalling(registration.installing);
        });

        const onBeforeInstall = (event: Event) => {
          event.preventDefault();
          if (localStorage.getItem(DISMISS_KEY) === "1") return;
          deferredPrompt.current = event as BeforeInstallPromptEvent;
          setInstallable(true);
        };
        const onInstalled = () => {
          deferredPrompt.current = null;
          setInstallable(false);
          setHidden(true);
        };
        window.addEventListener("beforeinstallprompt", onBeforeInstall);
        window.addEventListener("appinstalled", onInstalled);

        return () => {
          window.removeEventListener("beforeinstallprompt", onBeforeInstall);
          window.removeEventListener("appinstalled", onInstalled);
        };
      } catch (cause) {
        // Registrierung darf nie die App stören (z. B. inkognito/supported):
        console.warn("service worker registration failed", cause);
        return undefined;
      }
    };

    let removeListeners: (() => void) | undefined;
    void register().then((cleanup) => {
      if (!cancelled) removeListeners = cleanup;
    });

    return () => {
      cancelled = true;
      removeListeners?.();
    };
  }, []);

  // M5 AP5: Sync-Engine (Queue-Abgleich, online-Events, Intervall).
  useEffect(() => startSyncEngine(), []);

  const applyUpdate = useCallback(() => {
    const onControllerChange = () => {
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      onControllerChange,
      { once: true },
    );
    void navigator.serviceWorker.getRegistration().then((registration) => {
      registration?.waiting?.postMessage({ type: "SKIP_WAITING" });
      // Falls kein waiting-Worker existiert (bereits aktiv):
      if (!registration?.waiting) window.location.reload();
    });
  }, []);

  const installApp = useCallback(async () => {
    const prompt = deferredPrompt.current;
    if (!prompt) return;
    deferredPrompt.current = null;
    setInstallable(false);
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") {
      setHidden(true);
    } else {
      // Abgelehnt: nicht mehr von selbst anbieten:
      localStorage.setItem(DISMISS_KEY, "1");
    }
  }, []);

  const dismissInstall = useCallback(() => {
    localStorage.setItem(DISMISS_KEY, "1");
    setInstallable(false);
    setHidden(true);
  }, []);

  if (hidden) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-3 print:hidden">
      {updateReady ? (
        <div
          role="status"
          className="pointer-events-auto flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 shadow-lg"
        >
          <span>Neue Version verfügbar – neu laden?</span>
          <button
            type="button"
            onClick={applyUpdate}
            className="rounded-md bg-amber-600 px-3 py-1 text-sm font-semibold text-white hover:bg-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-1"
          >
            Neu laden
          </button>
          <button
            type="button"
            onClick={() => setUpdateReady(false)}
            className="text-amber-700 underline-offset-2 hover:underline"
          >
            Später
          </button>
        </div>
      ) : null}

      {installable && !updateReady ? (
        <div
          role="status"
          className="pointer-events-auto flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm text-slate-700 shadow-lg"
        >
          <span>App installieren?</span>
          <button
            type="button"
            onClick={() => void installApp()}
            className="rounded-md bg-slate-800 px-3 py-1 text-sm font-semibold text-white hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-500 focus:ring-offset-1"
          >
            Installieren
          </button>
          <button
            type="button"
            onClick={dismissInstall}
            className="text-slate-500 underline-offset-2 hover:underline"
          >
            Nicht jetzt
          </button>
        </div>
      ) : null}
    </div>
  );
}

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
