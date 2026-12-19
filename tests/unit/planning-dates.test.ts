import { describe, expect, it } from "vitest";
import {
  addDays,
  appTimezone,
  compareDates,
  daysInclusive,
  isValidDate,
  startOfWeek,
  todayInTimezone,
  weekDays,
  weekStartFor,
} from "@/lib/planning/dates";

describe("Date-only-Datumslogik (M4)", () => {
  it("validiert echte Kalenderdaten und verwirft ungültige", () => {
    expect(isValidDate("2026-12-21")).toBe(true);
    expect(isValidDate("2024-02-29")).toBe(true); // Schaltjahr
    expect(isValidDate("2026-02-29")).toBe(false);
    expect(isValidDate("2026-13-01")).toBe(false);
    expect(isValidDate("2026-00-10")).toBe(false);
    expect(isValidDate("2026-04-31")).toBe(false);
    expect(isValidDate("21.12.2026")).toBe(false);
    expect(isValidDate("2026-12-21T00:00:00Z")).toBe(false);
    expect(isValidDate("")).toBe(false);
  });

  it("beginnt die Woche am Montag, auch über Monats- und Jahresgrenzen", () => {
    //2026-12-21 ist ein Montag:
    expect(startOfWeek("2026-12-21")).toBe("2026-12-21");
    // Sonntag2026-12-27 → Montag davor:
    expect(startOfWeek("2026-12-27")).toBe("2026-12-21");
    // Freitag2026-01-02 → Montag29.12.2025 (Jahreswechsel):
    expect(startOfWeek("2026-01-02")).toBe("2025-12-29");
    // Monatsgrenze:2026-03-01 (Sonntag) → Montag23.02.:
    expect(startOfWeek("2026-03-01")).toBe("2026-02-23");
  });

  it("verschiebt Daten korrekt über Monats-, Jahres- und Schaltjahrsgrenzen", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2026-12-21", 6)).toBe("2026-12-27");
    expect(addDays("2026-12-21", -7)).toBe("2026-12-14");
  });

  it("zählt Tage inklusive beider Grenzen", () => {
    expect(daysInclusive("2026-12-21", "2026-12-27")).toBe(7);
    expect(daysInclusive("2026-12-21", "2026-12-21")).toBe(1);
    expect(daysInclusive("2026-12-31", "2027-01-02")).toBe(3);
  });

  it("vergleicht ISO-Daten lexicographisch", () => {
    expect(compareDates("2026-12-21", "2026-12-27")).toBe(-1);
    expect(compareDates("2026-12-27", "2026-12-21")).toBe(1);
    expect(compareDates("2026-12-21", "2026-12-21")).toBe(0);
  });

  it("liefert die7 Tage einer Woche ab Montag", () => {
    expect(weekDays("2026-12-21")).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
    ]);
    expect(weekStartFor("2026-12-24", 0)).toBe("2026-12-21");
    expect(weekStartFor("2026-12-24", 1)).toBe("2026-12-28");
    expect(weekStartFor("2026-12-24", -1)).toBe("2026-12-14");
    // Jahreswechsel:
    expect(weekStartFor("2027-01-01", 0)).toBe("2026-12-28");
  });

  it("berechnet „heute“ zeitzonenfest ohne UTC-Tagesverschiebung", () => {
    //23:30 UTC am31.12. → in Berlin (UTC+1) bereits der01.01.:
    const late = new Date("2026-12-31T23:30:00Z");
    expect(todayInTimezone("Europe/Berlin", late)).toBe("2027-01-01");
    expect(todayInTimezone("UTC", late)).toBe("2026-12-31");
    // Früher Morgen UTC → Berlin noch am Vortag:
    const early = new Date("2027-01-01T00:30:00Z");
    expect(todayInTimezone("Europe/Berlin", early)).toBe("2027-01-01");
    expect(todayInTimezone("America/New_York", early)).toBe("2026-12-31");
  });

  it("kennt eine dokumentierte Standardzeitzone", () => {
    expect(appTimezone()).toBe("Europe/Berlin");
  });
});
