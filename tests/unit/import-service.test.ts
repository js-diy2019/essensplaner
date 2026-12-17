import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Unit-Tests des Import-Services (M2) mit kontrolliertem Fetch-Mock:
 * Extraktor-Auswahl, Fehlercodes und Rate-Limit – ohne Netzwerk.
 */

const fixtureDir = path.resolve(__dirname, "../fixtures/import");
const fixture = (name: string) =>
  readFileSync(path.join(fixtureDir, name), "utf8");

const safeFetchMock = vi.hoisted(() => ({
  safeFetchHtml: vi.fn(),
}));

vi.mock("@/server/import/safe-fetch", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("@/server/import/safe-fetch")
  >();
  return {
    ...original,
    safeFetchHtml: safeFetchMock.safeFetchHtml,
  };
});

import { buildImportPreview } from "@/server/import/import-service";
import { ImportError } from "@/server/import/types";

// Frische Benutzer-IDs pro Test: die Rate-Limit-Buckets sind prozess-global
// und zeitbasiert – Werte dürfen sich nicht überschneiden.
const USER_ID = "99999999-9999-4999-8999-999999999999";
const USER_RATE_A = "11111111-1111-4111-8111-111111111111";
const USER_SPLIT_A = "33333333-3333-4333-8333-333333333333";
const USER_SPLIT_B = "44444444-4444-4444-8444-444444444444";

function mockPage(fixtureName: string, url = "https://example.com/rezept") {
  safeFetchMock.safeFetchHtml.mockResolvedValue({
    html: fixture(fixtureName),
    finalUrl: url,
    contentType: "text/html",
  });
}

describe("buildImportPreview", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("extrahiert per JSON-LD und normalisiert zur Vorschau", async () => {
    mockPage("full-recipe.html");
    const preview = await buildImportPreview(
      USER_ID,
      "https://example.com/rezept",
    );

    expect(preview.extractor).toBe("json-ld");
    expect(preview.recipe.title).toBe("Import-Testrezept");
    expect(preview.recipe.defaultServings).toBe("4");
    expect(preview.recipe.servingsLabel).toBe("Portionen");
    expect(preview.recipe.sourceUrl).toBe("https://example.com/rezept");
    expect(preview.recipe.sourceName).toBe("example.com");
    // Zutaten in erkannter Reihenfolge, rawText erhalten:
    expect(preview.recipe.ingredients[0]).toMatchObject({
      rawText: "200 g Mehl",
      quantity: "200",
      unit: "g",
      ingredientName: "Mehl",
    });
    // Bereichszeile bleibt unstrukturiert + Warnung:
    const ambiguous = preview.recipe.ingredients.find(
      (line) => line.quantity === null && line.rawText.includes("–"),
    );
    expect(ambiguous?.rawText).toBe("1–2 Tomaten");
    expect(
      preview.warnings.some((w) => w.code === "INGREDIENT_AMBIGUOUS"),
    ).toBe(true);
    // Duplikatschritt entfernt, Reihenfolge erhalten:
    expect(preview.recipe.steps.map((s) => s.text)).toEqual([
      "Mehl, Öl und Salz verrühren.",
      "Zwiebeln anbraten.",
      "Alles mischen und servieren.",
    ]);
  });

  it("verwendet Microdata als Fallback", async () => {
    mockPage("microdata-basic.html");
    const preview = await buildImportPreview(
      USER_ID,
      "https://example.com/suppe",
    );
    expect(preview.extractor).toBe("microdata");
    expect(preview.recipe.title).toBe("Tomatensuppe");
  });

  it("liefert NO_RECIPE_FOUND, wenn weder JSON-LD noch Microdata passen", async () => {
    mockPage("no-recipe.html");
    await expect(
      buildImportPreview(USER_ID, "https://example.com/blog"),
    ).rejects.toMatchObject({ code: "NO_RECIPE_FOUND" });
    // Kein Speichern, kein DB-Eintrag – nur Fehler:
    await expect(
      buildImportPreview(USER_ID, "https://example.com/blog"),
    ).rejects.toBeInstanceOf(ImportError);
  });

  it("lehnt ungültige URLs vor jedem Abruf ab", async () => {
    await expect(
      buildImportPreview(USER_ID, "http://127.0.0.1/geheim"),
    ).rejects.toMatchObject({ code: "URL_NOT_ALLOWED" });
    await expect(buildImportPreview(USER_ID, "keine-url")).rejects.toMatchObject(
      { code: "INVALID_URL" },
    );
    expect(safeFetchMock.safeFetchHtml).not.toHaveBeenCalled();
  });

  it("begrenzt Importversuche pro Benutzer (Rate-Limit)", async () => {
    vi.stubEnv("IMPORT_RATE_LIMIT", "2");
    mockPage("full-recipe.html");

    await buildImportPreview(USER_RATE_A, "https://example.com/a");
    await buildImportPreview(USER_RATE_A, "https://example.com/b");
    await expect(
      buildImportPreview(USER_RATE_A, "https://example.com/c"),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("unterscheidet Benutzer-Kontingente", async () => {
    vi.stubEnv("IMPORT_RATE_LIMIT", "1");
    mockPage("full-recipe.html");

    await buildImportPreview(USER_SPLIT_A, "https://example.com/a");
    await expect(
      buildImportPreview(USER_SPLIT_A, "https://example.com/b"),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    // Anderer Benutzer hat eigenes Kontingent:
    await expect(
      buildImportPreview(USER_SPLIT_B, "https://example.com/a"),
    ).resolves.toHaveProperty("recipe");
  });
});
