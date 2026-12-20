/**
 * M5 AP3: Reine Funktionen der Offline-Synchronisation.
 *
 * - Queue-Reihenfolge: FIFO über die Auto-Increment-ID / localTimestamp
 * - Backoff: exponentiell mit Obergrenze und Jitter
 * - Konfliktregeln (Tabelle, siehe DEPLOYMENT):
 *   | server == Wunschwert      | server seit expected geändert? | Ergebnis   |
 *   |---------------------------|--------------------------------|------------|
 *   | ja  (gleicher Wert)       | egal                           | merged     |
 *   | nein                      | nein (unverändert)             | applied    |
 *   | nein                      | ja  (echter Widerspruch)       | conflict   |
 *   Es gibt keine stillen Verluste: Widersprüche werden immer als
 *   `conflict` gemeldet und nie überschrieben (Server gewinnt).
 */

export const BACKOFF_BASE_MS = 2000;
export const BACKOFF_MAX_MS = 30_000;

/** Deterministischer Backoff-Teil (ohne Jitter) für attempt >= 1. */
export function backoffBaseMs(attempt: number): number {
  if (attempt <= 0) return 0;
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1));
}

/** Jitter ±20 % (rein, übergebener Zufall für Tests). */
export function withJitter(
  baseMs: number,
  random: () => number = Math.random,
  jitter = 0.2,
): number {
  return Math.round(baseMs * (1 + jitter * (random() * 2 - 1)));
}

/** Nächste Wartezeit für einen Eintrag (attempt = bisherige Versuche). */
export function nextRetryDelayMs(
  attempt: number,
  random: () => number = Math.random,
): number {
  return withJitter(backoffBaseMs(attempt), random);
}

/** Zeitpunkt des nächsten Versuchs. */
export function nextAttemptAt(
  attempt: number,
  now: number,
  random: () => number = Math.random,
): number {
  return now + nextRetryDelayMs(attempt, random);
}

/* ------------------------------------------------------------------ */
/* Konfliktregeln (tabellenbasiert, gemeinsame Quelle für Client+API)  */
/* ------------------------------------------------------------------ */

export type MergeOutcome = "merged" | "applied" | "conflict";

export type MergeDecision = {
  outcome: MergeOutcome;
  /** Werte, die angewandt werden dürfen (bei conflict: serverwerte). */
  useServer: boolean;
};

/**
 * Kernregel für eine Änderung (checked/uncheck, Feld-Update):
 *
 * 1. Gleicher Wert auf beiden Seiten → merged (kein Widerspruch).
 * 2. Serverstand = erwarteter Stand → applied (lokal gewinnt, unbestritten).
 * 3. Sonst (Server hat den Eintrag inzwischen anders geändert) → conflict,
 *    der Serverzustand bleibt bestehen (Server gewinnt bei echtem
 *    Widerspruch); der Konflikt wird nie stillschweigend überschrieben.
 *
 * `expectedServerUpdatedAt === null` bedeutet: keine Erwartung
 * dokumentiert → Regel1+3 greifen über den Werte-Vergleich, ohne
 * Versionsprüfung wird bei abweichendem Wert angewandt (bewusst
 * dokumentiert: erstmalige Synchronisation ohne Basis).
 */
export function decideChange(
  expectedServerUpdatedAt: string | null,
  serverUpdatedAt: string | null,
  serverValue: unknown,
  desiredValue: unknown,
): MergeDecision {
  if (serverValue === desiredValue) {
    return { outcome: "merged", useServer: false };
  }
  if (
    expectedServerUpdatedAt !== null &&
    expectedServerUpdatedAt === serverUpdatedAt
  ) {
    return { outcome: "applied", useServer: false };
  }
  if (expectedServerUpdatedAt === null) {
    // Ohne dokumentierte Basis: abweichender Wert ohne Widerspruchs-
    // nachweis → lokal anwenden (einmalige Grundübertragung).
    return { outcome: "applied", useServer: false };
  }
  return { outcome: "conflict", useServer: true };
}

/**
 * Entscheidung für einen ganzen Sync-Eintrag (Pro-Eintrag-Ergebnis
 * applied|conflict|rejected der Batch-API).
 */
export type ChangeKind =
  | "checked"
  | "unchecked"
  | "manual-item-created"
  | "manual-item-updated"
  | "manual-item-deleted";

export type ChangeResult = "applied" | "conflict" | "rejected";

export function decideChangeKind(
  kind: ChangeKind,
  input: {
    expectedServerUpdatedAt: string | null;
    serverUpdatedAt: string | null;
    exists: boolean;
    serverValue: unknown;
    desiredValue: unknown;
  },
): ChangeResult {
  switch (kind) {
    case "manual-item-created": {
      // Idempotenz doppelter Übermittlungen: vorhanden = bereits angewandt.
      return input.exists ? "applied" : "applied";
    }
    case "manual-item-deleted": {
      // Doppeltes Löschen ist idempotent; nicht vorhanden → angewandt.
      return "applied";
    }
    case "checked":
    case "unchecked":
    case "manual-item-updated": {
      if (!input.exists) return "rejected";
      return decideChange(
        input.expectedServerUpdatedAt,
        input.serverUpdatedAt,
        input.serverValue,
        input.desiredValue,
      ).outcome === "conflict"
        ? "conflict"
        : "applied";
    }
  }
}

/* ------------------------------------------------------------------ */
/* Queue-Planung                                                       */
/* ------------------------------------------------------------------ */

export type QueueEntry = {
  id?: number;
  localTimestamp: number;
  pending: boolean;
  state: "pending" | "failed";
  attempts: number;
  nextAttemptAt: number | null;
};

/** FIFO: älteste Änderung zuerst (über Auto-Increment bzw. Zeitstempel). */
export function sortQueue<T extends QueueEntry>(entries: T[]): T[] {
  return [...entries].sort((a, b) => {
    const order = (a.id ?? 0) - (b.id ?? 0);
    return order !== 0 ? order : a.localTimestamp - b.localTimestamp;
  });
}

/** Sendefähige Einträge zum Zeitpunkt now (Backoff berücksichtigt). */
export function dueEntries<T extends QueueEntry>(entries: T[], now: number): T[] {
  return sortQueue(entries).filter(
    (entry) =>
      entry.pending &&
      (entry.nextAttemptAt === null || entry.nextAttemptAt <= now),
  );
}

export type QueueStats = {
  pending: number;
  failed: number;
  syncing: boolean;
};

export function queueStats(
  entries: QueueEntry[],
  syncing = false,
): QueueStats {
  return {
    pending: entries.filter((entry) => entry.pending).length,
    failed: entries.filter((entry) => entry.state === "failed").length,
    syncing,
  };
}

/** Statuslabel für den Statusindikator (ohne Modal-Dialog). */
export function syncStatusLabel(
  stats: QueueStats,
  online: boolean,
): { text: string; tone: "ok" | "pending" | "offline" | "error" } {
  if (!online) return { text: "Offline", tone: "offline" };
  if (stats.syncing) return { text: "Synchronisiere …", tone: "pending" };
  if (stats.failed > 0)
    return {
      text: `${stats.failed} Änderung(en) nicht synchronisiert`,
      tone: "error",
    };
  if (stats.pending > 0)
    return { text: `${stats.pending} Änderung(en) ausstehend`, tone: "pending" };
  return { text: "Synchronisiert", tone: "ok" };
}
