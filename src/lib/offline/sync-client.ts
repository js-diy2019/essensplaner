import {
  countPendingChanges,
  offlineDb,
  type OfflineItem,
  type PendingChange,
} from "./db";
import { cleanupAfterSync, enforceChangeLimit } from "./storage";
import {
  dueEntries,
  nextAttemptAt,
  queueStats,
  type QueueStats,
} from "./sync";

/**
 * M5 AP5: Sync-Engine des Clients.
 *
 * - Änderungen laufen über die IndexedDB-Queue (FIFO, Backoff)
 * - Verarbeitung über die Batch-API `POST …/sync`; Ergebnisse pro
 *   Eintrag: applied → Serverstand übernehmen, conflict → SERVERZUSTAND
 *   übernehmen (Server gewinnt, sichtbar in der Statuszeile – kein
 *   stiller Verlust), rejected → verwerfen und vermerken
 * - Status-Events für den Statusindikator (ohne Modal-Dialog)
 */

export type SyncState = {
  online: boolean;
  syncing: boolean;
  stats: QueueStats;
  lastSyncAt: number | null;
  /** Anzahl Konflikte des letzten Sync-Laufs (Serverstand übernommen). */
  conflicts: number;
  /** Anzahl abgelehnter Änderungen des letzten Laufs. */
  rejected: number;
};

const initialState: SyncState = {
  online: typeof navigator === "undefined" ? true : navigator.onLine !== false,
  syncing: false,
  stats: { pending: 0, failed: 0, syncing: false },
  lastSyncAt: null,
  conflicts: 0,
  rejected: 0,
};

let state: SyncState = { ...initialState };
const listeners = new Set<(next: SyncState) => void>();

function emit(patch: Partial<SyncState>): void {
  state = {
    ...state,
    ...patch,
    stats: { ...state.stats, ...patch.stats },
  };
  for (const listener of listeners) listener(state);
}

export function getSyncState(): SyncState {
  return state;
}

export function subscribeSync(
  listener: (next: SyncState) => void,
): () => void {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
}

async function refreshStats(): Promise<void> {
  const changes = await offlineDb.changes.toArray();
  emit({ stats: queueStats(changes, state.syncing) });
}

/** Änderung in die Queue aufnehmen und einen Sync anstoßen. */
export async function enqueueChange(
  change: Omit<
    PendingChange,
    | "id"
    | "clientChangeId"
    | "pending"
    | "state"
    | "attempts"
    | "nextAttemptAt"
    | "serverTimestamp"
    | "localTimestamp"
    | "error"
  > & { localTimestamp?: number },
): Promise<void> {
  await offlineDb.changes.add({
    ...change,
    clientChangeId: crypto.randomUUID(),
    localTimestamp: change.localTimestamp ?? Date.now(),
    pending: true,
    state: "pending",
    attempts: 0,
    nextAttemptAt: null,
    serverTimestamp: null,
    error: null,
  });
  await enforceChangeLimit();
  await refreshStats();
  void syncNow();
}

type SyncResultEntry = {
  clientChangeId: string;
  result: "applied" | "conflict" | "rejected";
  item: {
    id: string;
    checked: boolean;
    checkedAt: string | null;
    updatedAt: string;
  } | null;
  reason: string | null;
};

let syncInFlight = false;

/**
 * Queue an den Server senden (nur wenn online). `force` umgeht das
 * Backoff-Fenster (manueller „Erneut synchronisieren"-Button).
 */
export async function syncNow(options: { force?: boolean } = {}): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    emit({ online: false });
    return;
  }
  if (syncInFlight) return;

  const all = await offlineDb.changes.toArray();
  if (all.length === 0) {
    emit({ online: true, stats: queueStats(all, false) });
    return;
  }
  const now = Date.now();
  const due = options.force
    ? all.filter((entry) => entry.pending)
    : dueEntries(all, now);
  if (due.length === 0) {
    emit({ online: true, stats: queueStats(all, false) });
    return;
  }

  syncInFlight = true;
  emit({ online: true, syncing: true, stats: queueStats(all, true) });

  const byList = new Map<string, typeof due>();
  for (const change of due) {
    const bucket = byList.get(change.listId) ?? [];
    bucket.push(change);
    byList.set(change.listId, bucket);
  }

  let conflicts = 0;
  let rejected = 0;
  let networkError = false;

  for (const [listId, changes] of byList) {
    const ordered = [...changes].sort(
      (a, b) => (a.id ?? 0) - (b.id ?? 0) || a.localTimestamp - b.localTimestamp,
    );
    try {
      const response = await fetch(`/api/shopping-lists/${listId}/sync`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          changes: ordered.map((change) => ({
            clientChangeId: change.clientChangeId,
            itemId: change.itemId,
            change: change.change,
            payload: change.payload,
            expectedServerUpdatedAt: change.expectedServerUpdatedAt,
            localTimestamp: new Date(change.localTimestamp).toISOString(),
          })),
        }),
      });
      if (!response.ok) {
        throw new Error(`sync http ${response.status}`);
      }
      const body = (await response.json()) as { results: SyncResultEntry[] };
      for (const entry of body.results) {
        const change = ordered.find(
          (candidate) => candidate.clientChangeId === entry.clientChangeId,
        );
        if (!change) continue;
        if (entry.result === "applied" && entry.item) {
          await applyServerItem(change.itemId, entry.item, {
            pending: false,
            createdOffline: false,
          });
          await offlineDb.changes
            .where("clientChangeId")
            .equals(change.clientChangeId)
            .delete();
        } else if (entry.result === "conflict") {
          // Server gewinnt: Serverzustand übernehmen und sichtbar machen.
          if (entry.item) {
            await applyServerItem(change.itemId, entry.item, {
              pending: false,
              createdOffline: false,
            });
          }
          conflicts += 1;
          await offlineDb.changes
            .where("clientChangeId")
            .equals(change.clientChangeId)
            .delete();
        } else if (entry.result === "rejected") {
          rejected += 1;
          await offlineDb.changes
            .where("clientChangeId")
            .equals(change.clientChangeId)
            .delete();
        }
      }
      await cleanupAfterSync(listId);
    } catch {
      networkError = true;
      for (const change of ordered) {
        await offlineDb.changes
          .where("clientChangeId")
          .equals(change.clientChangeId)
          .modify({
            attempts: (change.attempts ?? 0) + 1,
            nextAttemptAt: nextAttemptAt((change.attempts ?? 0) + 1, Date.now()),
            state: "failed",
            error: "Synchronisation fehlgeschlagen.",
          });
      }
    }
  }

  syncInFlight = false;
  await refreshStats();
  emit({
    online: !networkError && navigator.onLine !== false,
    syncing: false,
    lastSyncAt: Date.now(),
    conflicts,
    rejected,
  });
}

async function applyServerItem(
  itemId: string | null,
  serverItem: {
    id: string;
    checked: boolean;
    checkedAt: string | null;
    updatedAt: string;
  },
  flags: Partial<OfflineItem>,
): Promise<void> {
  if (!itemId) return;
  await offlineDb.items.update(itemId, {
    checked: serverItem.checked,
    checkedAt: serverItem.checkedAt,
    serverUpdatedAt: serverItem.updatedAt,
    localUpdatedAt: null,
    ...flags,
  });
}

/** Anzahl ausstehender Änderungen (für die Statuszeile). */
export async function pendingCount(): Promise<number> {
  return countPendingChanges();
}

let engineStarted = false;

/**
 * Sync-Engine starten: online-Events, periodischer Anlauf und ein
 * Startversuch (nur bei ausstehenden Änderungen).
 */
export function startSyncEngine(): () => void {
  if (engineStarted || typeof window === "undefined") return () => undefined;
  engineStarted = true;

  const onOnline = () => {
    emit({ online: true });
    void syncNow({ force: true });
  };
  const onOffline = () => emit({ online: false });
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);

  const timer = window.setInterval(() => {
    void (async () => {
      const pending = await countPendingChanges();
      if (pending > 0) void syncNow();
    })();
  }, 30_000);

  void (async () => {
    const pending = await countPendingChanges();
    if (pending > 0) void syncNow();
    else await refreshStats();
  })();

  return () => {
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOffline);
    window.clearInterval(timer);
    engineStarted = false;
  };
}
