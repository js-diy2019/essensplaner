import { readFileSync } from "node:fs";
import path from "node:path";
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

/**
 * M3 AP6: Duplikaterkennung über die kanonische Quell-URL.
 * - Vorschau liefert duplicateCandidates lesend (kein DB-Eintrag).
 * - POST /api/recipes antwortet mit409 DUPLICATE_SOURCE + Kandidaten.
 * - allowDuplicateSource: true (pro Anfrage) erlaubt die Kopie.
 * - Gleiche Quelle in zwei Haushalten ist zulässig; Rezepte ohne Quell-URL
 *   und gleiche Titel ohne gleiche Quelle bleiben unbetroffen.
 * Session-/Fetch-Muster wie in import.test.ts.
 */

const sessionState = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
}));
vi.mock("@/server/auth/session", () => ({
  getSessionUser: async () => sessionState.user,
  requireSessionUser: async () => {
    if (!sessionState.user) throw new Error("UNAUTHORIZED");
    return sessionState.user;
  },
}));

const fetchMock = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/server/import/safe-fetch", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("@/server/import/safe-fetch")
  >();
  return {
    ...original,
    safeFetchHtml: fetchMock.fn,
  };
});

import { GET as listGet, POST as recipePost } from "@/app/api/recipes/route";
import { POST as previewPost } from "@/app/api/recipes/import/preview/route";
import { registerUser } from "@/server/auth/register";
import { resetRateLimits } from "@/server/auth/rate-limit";
import { closeDb, truncateAll } from "../helpers/db";

const fixtureDir = path.resolve(__dirname, "../fixtures/import");
const fixture = (name: string) =>
  readFileSync(path.join(fixtureDir, name), "utf8");

const PREVIEW_URL = "http://test/api/recipes/import/preview";
const RECIPE_URL = "http://test/api/recipes";
const SOURCE = "https://example.com/rezept";

type UserCtx = { id: string; email: string };

async function createUser(email: string): Promise<UserCtx> {
  const result = await registerUser({ email, password: "geheim123" });
  if (!result.ok) throw new Error(`registration failed: ${result.code}`);
  return { id: result.userId, email: email.toLowerCase() };
}

function jsonRequest(method: string, body: unknown, url: string): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function mockPage(finalUrl = SOURCE) {
  fetchMock.fn.mockResolvedValue({
    html: fixture("full-recipe.html"),
    finalUrl,
    contentType: "text/html",
  });
}

/** Rezept-POST wie im Editor/Import-Wizard (Rohwerte, M1-Schema). */
function saveBody(overrides: Record<string, unknown> = {}) {
  return {
    title: "Importiertes Rezept",
    description: "",
    defaultServings: "4",
    servingsLabel: "Portionen",
    sourceUrl: SOURCE,
    sourceName: "",
    ingredientLines: [
      {
        rawText: "",
        quantity: "250",
        unit: "g",
        ingredientName: "Mehl",
        preparation: "",
        isOptional: false,
      },
    ],
    steps: [{ text: "Mischen." }],
    ...overrides,
  };
}

async function postRecipe(body: Record<string, unknown>): Promise<Response> {
  return recipePost(jsonRequest("POST", body, RECIPE_URL));
}

describe("Duplikaterkennung beim Import (M3 AP6)", () => {
  let user: UserCtx;

  beforeEach(async () => {
    await truncateAll();
    resetRateLimits();
    fetchMock.fn.mockReset();
    user = await createUser("dup-test@example.de");
    sessionState.user = user;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("meldet Kandidaten in der Vorschau, ohne die DB zu verändern", async () => {
    // Bestandsrezept über die vorhandene POST-Speicherung anlegen:
    const created = await postRecipe(saveBody());
    expect(created.status).toBe(201);

    // Zweite Vorschau derselben Quelle (mit Tracking-Parametern):
    mockPage();
    const preview = await previewPost(
      jsonRequest(
        "POST",
        { url: `${SOURCE}?utm_source=newsletter&utm_medium=email` },
        PREVIEW_URL,
      ),
    );
    expect(preview.status).toBe(200);
    const body = (await preview.json()) as {
      duplicateCandidates: Array<{
        id: string;
        title: string;
        sourceUrl: string | null;
      }>;
      recipe: { sourceUrl: string };
    };
    expect(body.duplicateCandidates).toHaveLength(1);
    expect(body.duplicateCandidates[0].title).toBe("Importiertes Rezept");
    expect(body.duplicateCandidates[0].sourceUrl).toBe(SOURCE);

    // Lesend: die Vorschau hat kein weiteres Rezept angelegt.
    const list = (await (
      await listGet(new Request("http://test/api/recipes"))
    ).json()) as { recipes: Array<{ id: string }> };
    expect(list.recipes).toHaveLength(1);
  });

  it("antwortet beim Speichern mit409 DUPLICATE_SOURCE und Kandidaten", async () => {
    const created = await postRecipe(saveBody());
    expect(created.status).toBe(201);
    const firstId = ((await created.json()) as { recipe: { id: string } })
      .recipe.id;

    const second = await postRecipe(saveBody());
    expect(second.status).toBe(409);
    const body = (await second.json()) as {
      error: {
        code: string;
        message: string;
        candidates: Array<{ id: string; title: string; sourceUrl: string }>;
      };
    };
    expect(body.error.code).toBe("DUPLICATE_SOURCE");
    expect(body.error.candidates).toHaveLength(1);
    expect(body.error.candidates[0].id).toBe(firstId);
    expect(second.headers.get("Location")).toBe(SOURCE);

    // Nicht gespeichert:
    const list = (await (
      await listGet(new Request("http://test/api/recipes"))
    ).json()) as { recipes: unknown[] };
    expect(list.recipes).toHaveLength(1);
  });

  it("speichert mit allowDuplicateSource: true ausdrücklich als Kopie", async () => {
    expect((await postRecipe(saveBody())).status).toBe(201);

    const copy = await postRecipe(
      saveBody({ title: "Kopie", allowDuplicateSource: true }),
    );
    expect(copy.status).toBe(201);

    const list = (await (
      await listGet(new Request("http://test/api/recipes"))
    ).json()) as { recipes: Array<{ title: string }> };
    expect(list.recipes).toHaveLength(2);
    expect(list.recipes.map((r) => r.title).sort()).toEqual([
      "Importiertes Rezept",
      "Kopie",
    ]);

    // Das Flag wird nie persistiert: ein erneuter Blick auf die Liste
    // enthält keine Duplikat-Felder.
    expect(Object.keys(list.recipes[0])).not.toContain("allowDuplicateSource");
  });

  it("erlaubt dieselbe Quelle in zwei verschiedenen Haushalten", async () => {
    expect((await postRecipe(saveBody())).status).toBe(201);

    const otherUser = await createUser("dup-other@example.de");
    sessionState.user = otherUser;
    const foreign = await postRecipe(saveBody({ title: "Fremdes Rezept" }));
    expect(foreign.status).toBe(201);

    // Jeder sieht nur sein eigenes Rezept:
    sessionState.user = user;
    const own = (await (
      await listGet(new Request("http://test/api/recipes"))
    ).json()) as { recipes: unknown[] };
    expect(own.recipes).toHaveLength(1);
  });

  it("betrifft Rezepte ohne Quell-URL und gleiche Titel ohne gleiche Quelle nicht", async () => {
    // Ohne Quell-URL zweimal speichern:
    expect(
      (await postRecipe(saveBody({ sourceUrl: "", title: "Ohne Quelle" })))
        .status,
    ).toBe(201);
    expect(
      (await postRecipe(saveBody({ sourceUrl: "", title: "Ohne Quelle" })))
        .status,
    ).toBe(201);

    // Gleicher Titel, andere Quelle → kein Duplikat:
    expect(
      (await postRecipe(
        saveBody({
          title: "Ohne Quelle",
          sourceUrl: "https://example.com/andere-seite",
        }),
      )).status,
    ).toBe(201);

    const list = (await (
      await listGet(new Request("http://test/api/recipes"))
    ).json()) as { recipes: unknown[] };
    expect(list.recipes).toHaveLength(3);
  });

  it("unterscheidet verschiedene Pfade derselben Domain", async () => {
    expect((await postRecipe(saveBody())).status).toBe(201);
    expect(
      (await postRecipe(
        saveBody({
          title: "Anderer Pfad",
          sourceUrl: "https://example.com/rezept/zweiter-teil",
        }),
      )).status,
    ).toBe(201);
  });
});
