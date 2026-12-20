"use client";

import { useSyncExternalStore } from "react";

function subscribe(callback: () => void): () => void {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function getSnapshot(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

function getServerSnapshot(): boolean {
  return true;
}

/**
 * M5 AP5: Online/Offline-Erkennung über die Browser-API (online-/
 * offline-Events) – Grundlage der Offline-Steuerung in der UI.
 * useSyncExternalStore statt setState-im-Effect (Reinheitsregeln).
 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
