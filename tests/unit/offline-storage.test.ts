import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_ITEMS,
  countPendingChanges,
  offlineDb,
  type OfflineItem,
  type OfflineList,
} from "@/lib/offline/db";
import {
  cleanupAfterSync,
  clearOfflineData,
  ensureUserScope,
  enforceChangeLimit,
  getActiveListId,
  loadOfflineList,
  saveListForOffline,
} from "@/lib/offline/storage";

/**
 * M5 AP2: IndexedDB-Layer – Speicherstrategie (eine Liste, Obergrenzen),
 * Kontowechsel-Schutz, Logout-Bereinigung und Sync-Restaufräumung.
 */

function list(id: string, userId = "user-1"): OfflineList {
  return {
    id,
    userId,
    title: `Einkaufsliste ${id}`,
    startDate: "2026-12-21",
    endDate: "2026-12-27",
    generatedAt: "2026-12-21T10:00:00.000Z",
    shareToken: null,
    lastSyncedAt: null,
    savedAt: Date.now(),
  };
}

function item(id: string, listId: string, position: number): OfflineItem {
  return {
    id,
    listId,
    kind: "generated",
    displayName: `Posten ${id}`,
    rawText: null,
    quantity: null,
    unit: null,
    category: "Sonstiges",
    position,
    checked: false,
    checkedAt: null,
    source: null,
    serverUpdatedAt: null,
    localUpdatedAt: null,
    pending: false,
    createdOffline: false,
    deletedOffline: false,
  };
}

async function clearAll(): Promise<void> {
  await Promise.all([
    offlineDb.lists.clear(),
    offlineDb.items.clear(),
    offlineDb.changes.clear(),
    offlineDb.meta.clear(),
  ]);
}

beforeEach(async () => {
  await clearAll();
});

describe("Offline-Speicherstrategie (M5 AP2)", () => {
  it("speichert genau die aktuelle Liste mit Einträgen", async () => {
    await saveListForOffline(list("l1"), [item("i1", "l1", 1), item("i2", "l1", 2)]);

    const loaded = await loadOfflineList("l1");
    expect(loaded?.list.title).toBe("Einkaufsliste l1");
    expect(loaded?.items.map((entry) => entry.id)).toEqual(["i1", "i2"]);
    expect(await getActiveListId()).toBe("l1");
  });

  it("verwirft ältere Listen beim Wechsel (wenn synchronisiert)", async () => {
    await saveListForOffline(list("l1"), [item("i1", "l1", 1)]);
    await saveListForOffline(list("l2"), [item("i9", "l2", 1)]);

    expect(await loadOfflineList("l1")).toBeNull();
    expect(await loadOfflineList("l2")).not.toBeNull();
    expect(await offlineDb.items.count()).toBe(1);
  });

  it("behält ältere Listen mit offenen Änderungen (kein stiller Verlust)", async () => {
    await saveListForOffline(list("l1"), [item("i1", "l1", 1)]);
    await offlineDb.changes.add({
      clientChangeId: "c1",
      listId: "l1",
      itemId: "i1",
      change: "checked",
      payload: { checked: true },
      expectedServerUpdatedAt: null,
      localTimestamp: Date.now(),
      serverTimestamp: null,
      pending: true,
      state: "pending",
      attempts: 0,
      nextAttemptAt: null,
      error: null,
    });

    await saveListForOffline(list("l2"), [item("i9", "l2", 1)]);

    expect(await loadOfflineList("l1")).not.toBeNull(); // pending bleibt
    expect(await loadOfflineList("l2")).not.toBeNull();
    expect(await countPendingChanges()).toBe(1);
  });

  it("begrenzt die Einträge je Liste auf MAX_ITEMS", async () => {
    const items = Array.from({ length: MAX_ITEMS + 20 }, (_, index) =>
      item(`i${index}`, "l1", index + 1),
    );
    await saveListForOffline(list("l1"), items);

    expect(await offlineDb.items.count()).toBe(MAX_ITEMS);
  });

  it("speichert keine Zugangsdaten (nur Listen-Metadaten)", async () => {
    await saveListForOffline(list("l1"), [item("i1", "l1", 1)]);
    const meta = await offlineDb.meta.toArray();
    expect(meta.map((entry) => entry.key).sort()).toEqual([
      "lastListId",
      "userId",
    ]);
    const serialized = JSON.stringify(await offlineDb.lists.toArray());
    expect(serialized).not.toMatch(/session|csrf|password|authjs/i);
  });
});

describe("Kontowechsel und Logout (M5 AP2)", () => {
  it("löst Kontowechsel über die gespeicherte userId auf", async () => {
    await saveListForOffline(list("l1", "user-a"), [item("i1", "l1", 1)]);
    expect(await ensureUserScope("user-a")).toBe(true);

    // Anderer Nutzer meldet sich an → Daten des Vorbenutzers weg:
    expect(await ensureUserScope("user-b")).toBe(false);
    expect(await offlineDb.lists.count()).toBe(0);
    expect(await offlineDb.items.count()).toBe(0);
    expect(await offlineDb.changes.count()).toBe(0);
  });

  it("clearOfflineData leert alle Tabellen (Logout)", async () => {
    await saveListForOffline(list("l1"), [item("i1", "l1", 1)]);
    await offlineDb.changes.add({
      clientChangeId: "c1",
      listId: "l1",
      itemId: "i1",
      change: "unchecked",
      payload: null,
      expectedServerUpdatedAt: null,
      localTimestamp: Date.now(),
      serverTimestamp: null,
      pending: true,
      state: "pending",
      attempts: 0,
      nextAttemptAt: null,
      error: null,
    });

    await clearOfflineData();

    expect(await offlineDb.lists.count()).toBe(0);
    expect(await offlineDb.items.count()).toBe(0);
    expect(await offlineDb.changes.count()).toBe(0);
    expect(await offlineDb.meta.count()).toBe(0);
    expect(await countPendingChanges()).toBe(0);
  });
});

describe("Sync-Restaufräumung (M5 AP2/AP3)", () => {
  it("cleanupAfterSync entfernt verarbeitete Änderungen und alte Listen", async () => {
    await saveListForOffline(list("l1"), [item("i1", "l1", 1)]);
    await offlineDb.changes.bulkAdd([
      {
        clientChangeId: "c1",
        listId: "l1",
        itemId: "i1",
        change: "checked",
        payload: { checked: true },
        expectedServerUpdatedAt: null,
        localTimestamp: Date.now(),
        serverTimestamp: null,
        pending: false, // bereits verarbeitet
        state: "pending",
        attempts: 0,
        nextAttemptAt: null,
        error: null,
      },
      {
        clientChangeId: "c2",
        listId: "l1",
        itemId: "i1",
        change: "unchecked",
        payload: null,
        expectedServerUpdatedAt: null,
        localTimestamp: Date.now(),
        serverTimestamp: null,
        pending: true, // offen → bleibt
        state: "pending",
        attempts: 0,
        nextAttemptAt: null,
        error: null,
      },
    ]);
    // Zweite Liste ohne offene Änderungen (Ruhezustand):
    await saveListForOffline(list("l2"), [item("i9", "l2", 1)]);

    await cleanupAfterSync("l1");

    const changes = await offlineDb.changes.toArray();
    expect(changes).toHaveLength(1);
    expect(changes[0].clientChangeId).toBe("c2");
    const stored = await offlineDb.lists.get("l1");
    expect(stored?.lastSyncedAt).toBeTypeOf("number");
  });

  it("enforceChangeLimit räumt nur nicht offene Überschüsse ab", async () => {
    const now = Date.now();
    const entries = Array.from({ length: 210 }, (_, index) => ({
      clientChangeId: `c${index}`,
      listId: "l1",
      itemId: null,
      change: "checked" as const,
      payload: null,
      expectedServerUpdatedAt: null,
      localTimestamp: now + index,
      serverTimestamp: null,
      pending: index < 190, // die ersten190 bleiben offen
      state: "pending" as const,
      attempts: 0,
      nextAttemptAt: null,
      error: null,
    }));
    await offlineDb.changes.bulkAdd(entries);

    await enforceChangeLimit();

    expect(await offlineDb.changes.count()).toBeLessThanOrEqual(200);
    // Offene Änderungen sind alle erhalten:
    expect(await countPendingChanges()).toBe(190);
  });
});
