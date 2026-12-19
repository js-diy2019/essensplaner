import Dexie, { type Table } from "dexie";

/**
 * M5 AP2: Lokaler Offline-Speicher der Einkaufsliste (IndexedDB/Dexie).
 *
 * Speicherstrategie (Obergrenzen, siehe README):
 * - Dauerhaft offline: genau EINE Liste (die aktuell geöffnete bzw.
 *   zuletzt verwendete); ältere Listen werden beim Speichern neuer
 *   Listen verworfen – es sei denn, sie besitzen noch offene
 *   Änderungen, die dann zuerst synchronisiert werden müssen.
 * - MAX_ITEMS begrenzt die Einträge je Liste, MAX_CHANGES die
 *   Änderungsqueue; bei Überlauf werden nur synchronisierte alte
 *   Einträge verworfen, offene Änderungen nie still gelöscht.
 * - Gespeichert werden ausschließlich Listendaten und Sync-Queue –
 *   NIE Sessiontokens oder sonstige Zugangsdaten (Cookies bleiben
 *   httpOnly im Browser).
 */

export const MAX_ITEMS = 500;
export const MAX_CHANGES = 200;

export type OfflineList = {
  id: string;
  userId: string;
  title: string;
  startDate: string;
  endDate: string;
  generatedAt: string;
  shareToken: string | null;
  /** Epoch-ms des letzten erfolgreichen Serverabgleichs. */
  lastSyncedAt: number | null;
  /** Epoch-ms des letzten Zugriffs (Reihenfolge der Verwendung). */
  savedAt: number;
};

export type OfflineItem = {
  id: string;
  listId: string;
  kind: "generated" | "manual";
  displayName: string;
  rawText: string | null;
  quantity: string | null;
  unit: string | null;
  category: string;
  position: number;
  checked: boolean;
  checkedAt: string | null;
  source: unknown[] | null;
  /** Server-`updatedAt` (ISO) des letzten gesehenen Serverstandes. */
  serverUpdatedAt: string | null;
  /** Epoch-ms der letzten lokalen Änderung (bzw. null). */
  localUpdatedAt: number | null;
  /** Es existiert eine offene Änderung für diesen Eintrag. */
  pending: boolean;
  /** Eintrag wurde offline angelegt und noch nie synchronisiert. */
  createdOffline: boolean;
  /** Eintrag wurde offline gelöscht und noch nicht auf dem Server. */
  deletedOffline: boolean;
};

export type ChangeType =
  | "checked"
  | "unchecked"
  | "manual-item-created"
  | "manual-item-updated"
  | "manual-item-deleted";

export type PendingChange = {
  /** Auto-Increment = definierte Sendereihenfolge (FIFO). */
  id?: number;
  /** Client-seitige UUID für Idempotenz bei Doppelübermittlung. */
  clientChangeId: string;
  listId: string;
  itemId: string | null;
  change: ChangeType;
  /** Payload der Änderung (z. B. neue Felder manueller Einträge). */
  payload: Record<string, unknown> | null;
  /** Server-`updatedAt` beim letzten Stand (Basis der Konfliktprüfung). */
  expectedServerUpdatedAt: string | null;
  localTimestamp: number;
  /** Server-`updatedAt` nach erfolgreicher Übermittlung. */
  serverTimestamp: string | null;
  pending: boolean;
  /** Letzter Sync-Versuch: "pending" | "failed" (mit Backoff-Neustart). */
  state: "pending" | "failed";
  /** Anzahl bisheriger Sendversuche (Backoff-Basis). */
  attempts: number;
  /** Epoch-ms des nächsten erlaubten Versuchs (Backoff). */
  nextAttemptAt: number | null;
  error: string | null;
};

export type MetaEntry = {
  key: "userId" | "lastListId" | "lastSyncAt";
  value: string | number | null;
};

class OfflineDatabase extends Dexie {
  lists!: Table<OfflineList, string>;
  items!: Table<OfflineItem, string>;
  changes!: Table<PendingChange, number>;
  meta!: Table<MetaEntry, string>;

  constructor() {
    super("essensplaner-offline");
    this.version(1).stores({
      lists: "id, userId, savedAt",
      items: "id, listId, position, checked",
      changes: "++id, clientChangeId, listId, state, localTimestamp",
      meta: "key",
    });
  }
}

export const offlineDb = new OfflineDatabase();

/** Anzahl offener (pending) Änderungen – für Statusanzeige und Limits. */
export async function countPendingChanges(): Promise<number> {
  return offlineDb.changes.filter((change) => change.pending).count();
}
