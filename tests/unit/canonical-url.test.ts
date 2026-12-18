import { describe, expect, it } from "vitest";
import { canonicalizeSourceUrl } from "@/lib/recipes/canonical-url";

/**
 * Unit-Tests der kanonischen URL-Bildung (M3, Duplikaterkennung).
 */

describe("canonicalizeSourceUrl", () => {
  const cases: Array<[string, string]> = [
    // Tracking-Parameter raus, fachliche bleiben erhalten:
    [
      "https://example.com/rezept?utm_source=x&utm_medium=y&id=7",
      "https://example.com/rezept?id=7",
    ],
    [
      "https://example.com/rezept?fbclid=abc&gclid=123&page=2",
      "https://example.com/rezept?page=2",
    ],
    // Groß-/Kleinschreibung von Tracking-Parametern:
    ["https://example.com/r?UTM_Source=x", "https://example.com/r"],
    // Fragment raus:
    ["https://example.com/rezept#schritt-2", "https://example.com/rezept"],
    // Host lowercase, Standardport entfällt:
    ["HTTPS://EXAMPLE.COM/Rezept", "https://example.com/Rezept"],
    ["http://example.com:80/rezept", "http://example.com/rezept"],
    ["https://example.com:443/rezept", "https://example.com/rezept"],
    // Nicht-Standardport bleibt:
    ["https://example.com:8443/rezept", "https://example.com:8443/rezept"],
    // Abschließender Slash wird entfernt (Vergleichsfall):
    ["https://example.com/rezept/", "https://example.com/rezept"],
    ["https://example.com/", "https://example.com"],
    ["https://example.com", "https://example.com"],
    // Query-Reihenfolge bleibt erhalten:
    [
      "https://example.com/r?b=2&a=1&c=3",
      "https://example.com/r?b=2&a=1&c=3",
    ],
    // Leere Werte und Kodierung bleiben vergleichbar:
    ["https://example.com/r?x=", "https://example.com/r?x="],
    ["https://example.com/r?suche=grüner salat", "https://example.com/r?suche=gr%C3%BCner%20salat"],
    // Whitespace drumherum:
    ["  https://example.com/rezept  ", "https://example.com/rezept"],
    // Gleiche Quelle mit/ohne Tracking → gleich:
    [
      "https://example.com/rezept?utm_source=nl",
      "https://example.com/rezept",
    ],
  ];

  for (const [input, expected] of cases) {
    it(`"${input}" → "${expected}"`, () => {
      expect(canonicalizeSourceUrl(input)).toBe(expected);
    });
  }

  it("liefert null für ungültige oder unzulässige Eingaben", () => {
    expect(canonicalizeSourceUrl("")).toBeNull();
    expect(canonicalizeSourceUrl("   ")).toBeNull();
    expect(canonicalizeSourceUrl(null)).toBeNull();
    expect(canonicalizeSourceUrl(undefined)).toBeNull();
    expect(canonicalizeSourceUrl("keine-url")).toBeNull();
    expect(canonicalizeSourceUrl("ftp://example.com/datei")).toBeNull();
    expect(canonicalizeSourceUrl("file:///etc/passwd")).toBeNull();
    expect(canonicalizeSourceUrl("javascript:alert(1)")).toBeNull();
  });
});
