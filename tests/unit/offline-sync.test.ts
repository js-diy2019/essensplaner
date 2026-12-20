import { describe, expect, it } from "vitest";
import {
  BACKOFF_MAX_MS,
  backoffBaseMs,
  decideChange,
  decideChangeKind,
  dueEntries,
  nextRetryDelayMs,
  queueStats,
  sortQueue,
  syncStatusLabel,
  withJitter,
} from "@/lib/offline/sync";

/**
 * M5 AP3: Sync-Queue-Planung und Konfliktregeln – reine Funktionen,
 * getestet gemäß Regel-Tabelle (keine stillen Verluste).
 */

describe("Backoff", () => {
  it("wächst exponentiell und wird gedeckelt", () => {
    expect(backoffBaseMs(0)).toBe(0);
    expect(backoffBaseMs(1)).toBe(2_000);
    expect(backoffBaseMs(2)).toBe(4_000);
    expect(backoffBaseMs(3)).toBe(8_000);
    expect(backoffBaseMs(10)).toBe(BACKOFF_MAX_MS);
    expect(backoffBaseMs(100)).toBe(BACKOFF_MAX_MS);
  });

  it("jittert deterministisch ±20 %", () => {
    expect(withJitter(1_000, () => 0.5)).toBe(1_000); // Mitte
    expect(withJitter(1_000, () => 0)).toBe(800); // -20 %
    expect(withJitter(1_000, () => 1)).toBe(1_200); // +20 %
    const delay = nextRetryDelayMs(1, () => 0);
    expect(delay).toBe(1_600); // 2000 × 0,8
  });
});

describe("Konfliktregeln (Tabelle)", () => {
  const basis = "2026-12-21T10:00:00.000Z";

  it("gleicher Wert auf beiden Seiten → merged (kein Widerspruch)", () => {
    // Erwartet ungleich aktuell, aber beide Seiten wollen dasselbe:
    const decision = decideChange("2026-12-21T09:00:00.000Z", basis, true, true);
    expect(decision.outcome).toBe("merged");
    expect(decision.useServer).toBe(false);
  });

  it("Serverstand = erwarteter Stand → applied (lokal gewinnt)", () => {
    const decision = decideChange(basis, basis, false, true);
    expect(decision.outcome).toBe("applied");
    expect(decision.useServer).toBe(false);
  });

  it("echter Widerspruch (Server anders geändert) → conflict, Server gewinnt", () => {
    const decision = decideChange(
      "2026-12-21T09:00:00.000Z",
      basis,
      false, // Server hat inzwischen auf false gesetzt
      true, // lokal weiter true
    );
    expect(decision.outcome).toBe("conflict");
    expect(decision.useServer).toBe(true);
  });

  it("ohne dokumentierte Basis (null) → abweichender Wert wird angewandt", () => {
    expect(decideChange(null, basis, false, true).outcome).toBe("applied");
    expect(decideChange(null, null, false, true).outcome).toBe("applied");
  });

  it("kein stiller Verlust: conflict überschreibt den Serverwert nie", () => {
    const decision = decideChange(
      "2026-12-21T09:00:00.000Z",
      basis,
      false,
      true,
    );
    expect(decision.useServer).toBe(true);
    // Der Aufrufer muss den Serverzustand übernehmen:
    const serverValue = false;
    expect(decision.useServer ? serverValue : true).toBe(false);
  });
});

describe("Pro-Eintrag-Ergebnisse der Batch-API", () => {
  const now = "2026-12-21T10:00:00.000Z";

  it("manuelle Anlage ist bei Doppelübermittlung idempotent (applied)", () => {
    expect(
      decideChangeKind("manual-item-created", {
        expectedServerUpdatedAt: null,
        serverUpdatedAt: now,
        exists: true,
        serverValue: null,
        desiredValue: null,
      }),
    ).toBe("applied");
    expect(
      decideChangeKind("manual-item-created", {
        expectedServerUpdatedAt: null,
        serverUpdatedAt: null,
        exists: false,
        serverValue: null,
        desiredValue: null,
      }),
    ).toBe("applied");
  });

  it("doppeltes Löschen ist idempotent (applied)", () => {
    expect(
      decideChangeKind("manual-item-deleted", {
        expectedServerUpdatedAt: now,
        serverUpdatedAt: null,
        exists: false,
        serverValue: null,
        desiredValue: null,
      }),
    ).toBe("applied");
  });

  it("fehlendes Item beim Abhaken → rejected", () => {
    expect(
      decideChangeKind("checked", {
        expectedServerUpdatedAt: now,
        serverUpdatedAt: null,
        exists: false,
        serverValue: null,
        desiredValue: true,
      }),
    ).toBe("rejected");
  });

  it("Konflikt und Normalfall beim Abhaken", () => {
    expect(
      decideChangeKind("checked", {
        expectedServerUpdatedAt: now,
        serverUpdatedAt: now,
        exists: true,
        serverValue: false,
        desiredValue: true,
      }),
    ).toBe("applied");
    expect(
      decideChangeKind("checked", {
        expectedServerUpdatedAt: "2026-12-21T09:00:00.000Z",
        serverUpdatedAt: now,
        exists: true,
        serverValue: false,
        desiredValue: true,
      }),
    ).toBe("conflict");
  });
});

describe("Queue-Reihenfolge und Planung", () => {
  const base = {
    localTimestamp: 1_000,
    pending: true,
    state: "pending" as const,
    attempts: 0,
    nextAttemptAt: null,
  };

  it("sendet FIFO (älteste Änderung zuerst)", () => {
    const sorted = sortQueue([
      { ...base, id: 3, localTimestamp: 3_000 },
      { ...base, id: 1, localTimestamp: 1_000 },
      { ...base, id: 2, localTimestamp: 2_000 },
    ]);
    expect(sorted.map((entry) => entry.id)).toEqual([1, 2, 3]);
  });

  it("berücksichtigt Backoff-Fenster und pending-Status", () => {
    const now = 10_000;
    const entries = [
      { ...base, id: 1, nextAttemptAt: null }, // fällig
      { ...base, id: 2, nextAttemptAt: now + 5_000 }, // noch gesperrt
      { ...base, id: 3, pending: false, nextAttemptAt: null }, // erledigt
      { ...base, id: 4, nextAttemptAt: now - 1 }, // fällig (Backoff vorbei)
    ];
    expect(dueEntries(entries, now).map((entry) => entry.id)).toEqual([1, 4]);
  });

  it("Statusindikator ohne Modal: offline/pending/sync/ok", () => {
    const empty = { pending: 0, failed: 0, syncing: false };
    expect(syncStatusLabel(empty, false).text).toBe("Offline");
    expect(syncStatusLabel(empty, false).tone).toBe("offline");
    expect(syncStatusLabel({ ...empty, pending: 3 }, true)).toEqual({
      text: "3 Änderung(en) ausstehend",
      tone: "pending",
    });
    expect(syncStatusLabel({ pending: 0, failed: 2, syncing: false }, true)).toEqual({
      text: "2 Änderung(en) nicht synchronisiert",
      tone: "error",
    });
    expect(syncStatusLabel(empty, true)).toEqual({
      text: "Synchronisiert",
      tone: "ok",
    });
    expect(syncStatusLabel({ ...empty, syncing: true }, true).text).toBe(
      "Synchronisiere …",
    );
  });

  it("queueStats zählt pending und failed", () => {
    const stats = queueStats([
      { ...base, id: 1, pending: true, state: "pending" },
      { ...base, id: 2, pending: true, state: "failed" },
      { ...base, id: 3, pending: false, state: "pending" },
    ]);
    expect(stats).toEqual({ pending: 2, failed: 1, syncing: false });
  });
});
