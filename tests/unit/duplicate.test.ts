import { describe, expect, it } from "vitest";
import { duplicateSourceUrl } from "@/server/import/duplicate";

describe("duplicateSourceUrl (M3 AP6)", () => {
  const existing = (sourceUrl: string | null) => [{ sourceUrl }];

  it("findet die kanonische Übereinstimmung (Tracking-Parameter weg)", () => {
    expect(
      duplicateSourceUrl(
        existing("https://example.de/rezept?utm_source=nl&utm_medium=email"),
        "https://example.de/rezept",
      ),
    ).toBe("https://example.de/rezept");
  });

  it("ignoriert Groß/Kleinschreibung, Standardports und Trailing-Slash", () => {
    expect(
      duplicateSourceUrl(
        existing("https://example.de/rezept/"),
        "https://EXAMPLE.de:443/rezept",
      ),
    ).toBe("https://example.de/rezept");
  });

  it("entfernt Fragmente und behält relevante Query-Parameter der Reihe nach", () => {
    // Die kanonische Form behält die Originalreihenfolge der Parameter
    // (keine Sortierung) – verglichen wird textlich.
    expect(
      duplicateSourceUrl(
        existing("https://example.de/rezept?a=1&b=2"),
        "https://example.de/rezept?a=1&b=2#schritt-3",
      ),
    ).toBe("https://example.de/rezept?a=1&b=2");
    expect(
      duplicateSourceUrl(
        existing("https://example.de/rezept?b=2&a=1"),
        "https://example.de/rezept?a=1&b=2",
      ),
    ).toBeNull();
  });

  it("unterscheidet verschiedene Pfade und Parameter sauber", () => {
    expect(
      duplicateSourceUrl(
        existing("https://example.de/rezept?a=1"),
        "https://example.de/rezept?a=2",
      ),
    ).toBeNull();
    expect(
      duplicateSourceUrl(
        existing("https://example.de/rezept"),
        "https://example.de/andere-seite",
      ),
    ).toBeNull();
  });

  it("liefert null, wenn keine Übereinstimmung oder keine URL vorliegt", () => {
    expect(duplicateSourceUrl([], "https://example.de")).toBeNull();
    expect(duplicateSourceUrl(existing("https://example.de"), null)).toBeNull();
    expect(duplicateSourceUrl(existing(null), "https://example.de")).toBeNull();
    expect(duplicateSourceUrl(existing(null), null)).toBeNull();
    // Nicht-http(s) ist ungültig und nie ein Treffer:
    expect(duplicateSourceUrl(existing("ftp://example.de"), "ftp://example.de")).toBeNull();
  });

  it("prüft alle Einträge und liefert die gemeinsame kanonische URL", () => {
    const rows = [
      { sourceUrl: "https://a.de/x" },
      { sourceUrl: null },
      { sourceUrl: "https://b.de/y?fbclid=123" },
    ];
    expect(duplicateSourceUrl(rows, "https://b.de/y")).toBe("https://b.de/y");
    expect(duplicateSourceUrl(rows, "https://c.de/z")).toBeNull();
  });
});
