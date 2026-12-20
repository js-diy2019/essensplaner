import {
  MAX_CHANGES,
  MAX_ITEMS,
  offlineDb,
  type OfflineItem,
  type OfflineList,
} from "./db";

/**
 * M5 AP2: Speicherstrategie, Kontowechsel- und Logout-Bereinigung.
 *
 * Reihenfolge beim Speichern: nur EINE Liste dauerhaft – andere Listen
 * werden verworfen, sofern keine offenen Änderungen vorliegen; bei
 * offenen Änderungen bleiben sie bis zum Sync erhalten (kein stiller
 * Datenverlust). Nach dem erfolgreichen Synchronisieren räumt
 * `cleanupAfterSync` die Reste auf.
 */

/** Alte, synchronisierte Listen und deren Einträge verwerfen. */
async function dropList(listId: string): Promise<void> {
  await offlineDb.transaction(
    "rw",
    offlineDb.lists,
    offlineDb.items,
    offlineDb.changes,
    async () => {
      await offlineDb.changes.where({ listId }).modify({ pending: false });
      await offlineDb.changes.where({ listId }).delete();
      await offlineDb.items.where({ listId }).delete();
      await offlineDb.lists.delete(listId);
    },
  );
}

/** Aktive Liste + Einträge für den Offline-Betrieb speichern. */
export async function saveListForOffline(
  list: OfflineList,
  items: OfflineItem[],
): Promise<void> {
  await offlineDb.transaction(
    "rw",
    offlineDb.lists,
    offlineDb.items,
    offlineDb.changes,
    offlineDb.meta,
    async () => {
      // Andere Listen verwerfen – außer sie haben offene Änderungen:
      const others = await offlineDb.lists
        .where("id")
        .notEqual(list.id)
        .toArray();
      for (const other of others) {
        const open = await offlineDb.changes
          .where("listId")
          .equals(other.id)
          .filter((change) => change.pending)
          .count();
        if (open === 0) await dropList(other.id);
      }

      // Einträge begrenzen (nur synchronisierte Überschüsse verwerfen):
      const sorted = [...items].sort((a, b) => a.position - b.position);
      const capped = sorted.slice(0, MAX_ITEMS);

      await offlineDb.lists.put(list);
      await offlineDb.items.where({ listId: list.id }).delete();
      if (capped.length > 0) await offlineDb.items.bulkPut(capped);
      await offlineDb.meta.put({ key: "lastListId", value: list.id });
      await offlineDb.meta.put({ key: "userId", value: list.userId });
    },
  );
}

/** Gespeicherte Liste + Einträge lesen (null, wenn nichts vorliegt). */
export async function loadOfflineList(
  listId: string,
): Promise<{ list: OfflineList; items: OfflineItem[] } | null> {
  const list = await offlineDb.lists.get(listId);
  if (!list) return null;
  const items = await offlineDb.items
    .where("listId")
    .equals(listId)
    .sortBy("position");
  return { list, items };
}

/** Zuletzt verwendete Liste (für den Offline-Einstieg). */
export async function getActiveListId(): Promise<string | null> {
  const entry = await offlineDb.meta.get("lastListId");
  return typeof entry?.value === "string" ? entry.value : null;
}

/**
 * Kontowechsel-Schutz: gehörte die gespeicherte Datenbasis einem anderen
 * Nutzer (oder war keine gesetzt), wird sie vollständig verworfen.
 * Liefert true, wenn Daten vorhanden und kompatibel waren.
 */
export async function ensureUserScope(userId: string): Promise<boolean> {
  const entry = await offlineDb.meta.get("userId");
  const stored = typeof entry?.value === "string" ? entry.value : null;
  if (stored && stored !== userId) {
    await clearOfflineData();
    return false;
  }
  if (!stored) {
    await offlineDb.meta.put({ key: "userId", value: userId });
    return false;
  }
  return true;
}

/**
 * Vollständige Bereinigung: alle Offline-Daten der Einkaufsliste löschen
 * (Logout, Kontowechsel) und die Service-Worker-Caches leeren lassen
 * (personenbezogene API-Antworten).
 */
export async function clearOfflineData(): Promise<void> {
  await offlineDb.transaction(
    "rw",
    offlineDb.lists,
    offlineDb.items,
    offlineDb.changes,
    offlineDb.meta,
    async () => {
      await Promise.all([
        offlineDb.lists.clear(),
        offlineDb.items.clear(),
        offlineDb.changes.clear(),
        offlineDb.meta.clear(),
      ]);
    },
  );
  if (
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    navigator.serviceWorker.controller
  ) {
    navigator.serviceWorker.controller.postMessage({ type: "CLEAR_CACHES" });
  }
}

/**
 * Nach erfolgreichem Sync: alte synchronisierte Listen verwerfen,
 * verarbeitete Queue-Einträge löschen, Zeitstempel aktualisieren.
 */
export async function cleanupAfterSync(listId: string): Promise<void> {
  await offlineDb.transaction(
    "rw",
    offlineDb.lists,
    offlineDb.items,
    offlineDb.changes,
    offlineDb.meta,
    async () => {
      const done = await offlineDb.changes
        .filter((change) => !change.pending)
        .primaryKeys();
      await offlineDb.changes.bulkDelete(done);
      const others = await offlineDb.lists
        .where("id")
        .notEqual(listId)
        .toArray();
      for (const other of others) {
        const open = await offlineDb.changes
          .where("listId")
          .equals(other.id)
          .filter((change) => change.pending)
          .count();
        if (open === 0) await dropList(other.id);
      }
      await offlineDb.lists.update(listId, { lastSyncedAt: Date.now() });
      await offlineDb.meta.put({ key: "lastSyncAt", value: Date.now() });
    },
  );
}

/**
 * Queue-Limit: offene Änderungen (pending) werden NIE verworfen; wenn die
 * Queue über MAX_CHANGES wächst, werden bereits verarbeitete Einträge
 * (pending=false) gelöscht – erst die ältesten.
 */
export async function enforceChangeLimit(): Promise<void> {
  const count = await offlineDb.changes.count();
  if (count <= MAX_CHANGES) return;
  const droppable = await offlineDb.changes
    .filter((change) => !change.pending)
    .primaryKeys();
  const excess = count - MAX_CHANGES;
  await offlineDb.changes.bulkDelete(droppable.slice(0, excess));
}
