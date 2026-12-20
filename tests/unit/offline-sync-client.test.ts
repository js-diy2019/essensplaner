import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { offlineDb } from "@/lib/offline/db";
import { enqueueChange, getSyncState, syncNow } from "@/lib/offline/sync-client";

/**
 * M5 AP5: Sync-Engine – Queue-Aufnahme, Batch-Versand, Backoff bei
 * Netzwerkfehlern, Konfliktanwendung (Server gewinnt) und Offline-Halt.
 */

const fetchMock = vi.fn();

beforeEach(async () => {
  await Promise.all([
    offlineDb.lists.clear(),
    offlineDb.items.clear(),
    offlineDb.changes.clear(),
    offlineDb.meta.clear(),
  ]);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { onLine: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function queueChange(overrides: Record<string, unknown> = {}) {
  return {
    listId: "list-1",
    itemId: "item-1",
    change: "checked" as const,
    payload: null,
    expectedServerUpdatedAt: "2026-12-21T10:00:00.000Z",
    ...overrides,
  };
}

function okResponse(results: Array<Record<string, unknown>>) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ results, applied: results.length, conflicts: 0, rejected: 0 }),
  } as Response;
}

describe("Sync-Engine (M5 AP5)", () => {
  it("sendet die Queue und verarbeitet applied-Ergebnisse", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        changes: Array<{ clientChangeId: string }>;
      };
      return okResponse(
        body.changes.map((entry) => ({
          clientChangeId: entry.clientChangeId,
          result: "applied",
          item: {
            id: "item-1",
            checked: true,
            checkedAt: "2026-12-21T11:00:00.000Z",
            updatedAt: "2026-12-21T11:00:00.000Z",
          },
          reason: null,
        })),
      );
    });

    await enqueueChange(queueChange());
    await vi.waitFor(async () => {
      expect(await offlineDb.changes.count()).toBe(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      "/api/shopping-lists/list-1/sync",
    );
    expect(getSyncState().stats.pending).toBe(0);
  });

  it("setzt bei Netzwerkfehlern Backoff (attempts, nextAttemptAt)", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));

    await enqueueChange(queueChange());
    await vi.waitFor(async () => {
      const changes = await offlineDb.changes.toArray();
      expect(changes[0]?.attempts).toBeGreaterThanOrEqual(1);
    });
    const change = (await offlineDb.changes.toArray())[0];
    expect(change.state).toBe("failed");
    expect(change.nextAttemptAt).toBeGreaterThan(Date.now() - 1);
    expect(change.pending).toBe(true); // offene Änderung bleibt erhalten
  });

  it("sendet nicht, wenn der Browser offline meldet", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    await enqueueChange(queueChange());
    await syncNow();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getSyncState().online).toBe(false);
  });

  it("übernimmt bei Konflikt den Serverzustand (Server gewinnt)", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        changes: Array<{ clientChangeId: string }>;
      };
      return okResponse(
        body.changes.map((entry) => ({
          clientChangeId: entry.clientChangeId,
          result: "conflict",
          item: {
            id: "item-1",
            checked: false, // Serverzustand bleibt bestehen
            checkedAt: null,
            updatedAt: "2026-12-21T12:00:00.000Z",
          },
          reason: null,
        })),
      );
    });

    await enqueueChange(queueChange());
    await vi.waitFor(async () => {
      expect(getSyncState().conflicts).toBe(1);
    });
    expect(await offlineDb.changes.count()).toBe(0);
    expect(getSyncState().stats.pending).toBe(0);
  });

  it("verwirft rejected-Änderungen und zählt sie", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        changes: Array<{ clientChangeId: string }>;
      };
      return okResponse(
        body.changes.map((entry) => ({
          clientChangeId: entry.clientChangeId,
          result: "rejected",
          item: null,
          reason: "Posten nicht gefunden.",
        })),
      );
    });

    await enqueueChange(queueChange());
    await vi.waitFor(async () => {
      expect(getSyncState().rejected).toBe(1);
    });
    expect(await offlineDb.changes.count()).toBe(0);
  });
});
