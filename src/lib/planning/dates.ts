/**
 * M4: Date-only-Datumslogik für Wochenplan und Einkaufslisten.
 *
 * Alle Kalenderdaten sind Strings `YYYY-MM-DD` und werden ausschließlich
 * über UTC-Rechenoperationen verarbeitet – es gibt keine Verschiebung
 * durch lokale Zeitumstellungen („kein UTC-Tagesverschiebungs-Bug").
 * Wochentage beginnen am Montag.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Echtes Kalenderdatum? (inkl. Monats-/Jahresgrenzen, Schaltjahr) */
export function isValidDate(value: string): boolean {
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function toUtcMs(value: string): number {
  const match = DATE_RE.exec(value);
  if (!match) throw new Error(`invalid date: ${value}`);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Lexikographischer Vergleich (ISO-Daten sind sortierbar). */
export function compareDates(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Kalenderdatum + n Tage (auch über Monats-/Jahresgrenzen). */
export function addDays(date: string, n: number): string {
  return toIsoDate(toUtcMs(date) + n * 86_400_000);
}

/** Anzahl Tage von `from` bis `to` inklusive beider Grenzen. */
export function daysInclusive(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / 86_400_000) + 1;
}

/** Erster Tag der Woche (Montag) eines Kalendertags. */
export function startOfWeek(date: string): string {
  const ms = toUtcMs(date);
  const day = new Date(ms).getUTCDay(); // 0 = Sonntag
  const offsetToMonday = (day + 6) % 7;
  return toIsoDate(ms - offsetToMonday * 86_400_000);
}

/** Die7 Kalendertage einer Woche ab Montag. */
export function weekDays(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** Montag der Woche, `weekOffset` Wochen relativ zum Ankerdatum. */
export function weekStartFor(date: string, weekOffset: number): string {
  return addDays(startOfWeek(date), weekOffset * 7);
}

/** „Heute“ in einer benannten IANA-Zeitzone als Date-only-String. */
export function todayInTimezone(
  timezone: string,
  now: Date = new Date(),
): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Produktionszeitzone der Anwendung (Dokumentation siehe README). */
export function appTimezone(): string {
  return process.env.APP_TIMEZONE?.trim() || "Europe/Berlin";
}
