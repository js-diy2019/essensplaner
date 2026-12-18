import { readFileSync } from "node:fs";
import path from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";

/**
 * Integrationstests des URL-Imports (M2):
 * Anmeldungspflicht, Vorschau ohne DB-Eintrag, kontrollierte Fehler,
 * Speicherung ausschließlich über die vorhandene POST /api/recipes.
 *
 * Der Fetch wird gemockt (lokale Fixtures) – kein Netzwerk, keine
 * Drittanbieter. Session/Mock-Muster wie in recipes.test.ts.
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

const fetchMock = vi.hoisted(() => ({
  fn: vi.fn(),
}));
vi.mock("@/server/import/safe-fetch", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("@/server/import/safe-fetch")
  >();
  return {
    ...original,
    safeFetchHtml: fetchMock.fn,
  };
});

import { GET as listGet } from "@/app/api/recipes/route";
import { POST as previewPost } from "@/app/api/recipes/import/preview/route";
import { registerUser } from "@/server/auth/register";
import { resetRateLimits } from "@/server/auth/rate-limit";
import { closeDb, truncateAll } from "../helpers/db";

const fixtureDir = path.resolve(__dirname, "../fixtures/import");
const fixture = (name: string) =>
  readFileSync(path.join(fixtureDir, name), "utf8");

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

function mockPage(fixtureName: string, finalUrl = "https://example.com/rezept") {
  fetchMock.fn.mockResolvedValue({
    html: fixture(fixtureName),
    finalUrl,
    contentType: "text/html",
  });
}

const PREVIEW_URL = "http://test/api/recipes/import/preview";

describe("POST /api/recipes/import/preview", () => {
  let user: UserCtx;

  beforeAll(async () => {
    await truncateAll();
    user = await createUser("import-test@example.de");
  });

  beforeEach(async () => {
    resetRateLimits();
    fetchMock.fn.mockReset();
    sessionState.user = user;
    mockPage("full-recipe.html");
  });

  afterAll(async () => {
    await closeDb();
  });

  it("lehnt anonyme Anfragen mit 401 ab", async () => {
    sessionState.user = null;
    const response = await previewPost(
      jsonRequest("POST", { url: "https://example.com/rezept" }, PREVIEW_URL),
    );
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("UNAUTHENTICATED");
    expect(fetchMock.fn).not.toHaveBeenCalled();
  });

  it("liefert eine Vorschau ohne DB-Eintrag", async () => {
    const before = await listGet(new Request("http://test/api/recipes"));
    const beforeBody = (await before.json()) as { recipes: unknown[] };
    expect(beforeBody.recipes).toHaveLength(0);

    const response = await previewPost(
      jsonRequest("POST", { url: "https://example.com/rezept" }, PREVIEW_URL),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.extractor).toBe("json-ld");
    expect(body.recipe.title).toBe("Import-Testrezept");
    expect(body.recipe.ingredients[0]).toMatchObject({
      rawText: "200 g Mehl",
      quantity: "200",
      unit: "g",
      ingredientName: "Mehl",
    });
    // Reihenfolge der Schritte bleibt erhalten:
    expect(body.recipe.steps.map((s: { text: string }) => s.text)).toEqual([
      "Mehl, Öl und Salz verrühren.",
      "Zwiebeln anbraten.",
      "Alles mischen und servieren.",
    ]);
    // Warnungen sind array mit Codes:
    expect(Array.isArray(body.warnings)).toBe(true);
    expect(
      body.warnings.some((w: { code: string }) => w.code === "INGREDIENT_AMBIGUOUS"),
    ).toBe(true);

    // KEIN Datenbankeintrag:
    const after = await listGet(new Request("http://test/api/recipes"));
    const afterBody = (await after.json()) as { recipes: unknown[] };
    expect(afterBody.recipes).toHaveLength(0);
  });

  it("lehnt interne URLs mit URL_NOT_ALLOWED ab – ohne DB-Eintrag", async () => {
    const response = await previewPost(
      jsonRequest("POST", { url: "http://127.0.0.1:5432/" }, PREVIEW_URL),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("URL_NOT_ALLOWED");
    expect(fetchMock.fn).not.toHaveBeenCalled();

    const check = await listGet(new Request("http://test/api/recipes"));
    expect(((await check.json()) as { recipes: unknown[] }).recipes).toHaveLength(0);
  });

  it("validiert die Anfrage (fehlendes url-Feld)", async () => {
    const response = await previewPost(
      jsonRequest("POST", {}, PREVIEW_URL),
    );
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.fields).toBeDefined();
    expect(fetchMock.fn).not.toHaveBeenCalled();
  });

  it("gibt FETCH_TIMEOUT als kontrollierten Fehler zurück", async () => {
    fetchMock.fn.mockRejectedValue(
      Object.assign(new Error("timeout"), { name: "TimeoutError" }),
    );
    // Der Service erwartet einen ImportError – als Fallback wird ein
    // allgemeiner Fehler gemappt; hier direkt den echten Code testen:
    const { ImportError } = await import("@/server/import/types");
    fetchMock.fn.mockRejectedValue(
      new ImportError("FETCH_TIMEOUT", "Die Seite hat zu lange nicht geantwortet."),
    );

    const response = await previewPost(
      jsonRequest("POST", { url: "https://example.com/slow" }, PREVIEW_URL),
    );
    expect(response.status).toBe(504);
    expect((await response.json()).error.code).toBe("FETCH_TIMEOUT");

    const check = await listGet(new Request("http://test/api/recipes"));
    expect(((await check.json()) as { recipes: unknown[] }).recipes).toHaveLength(0);
  });

  it("gibt NO_RECIPE_FOUND zurück, wenn nichts brauchbar ist", async () => {
    mockPage("no-recipe.html");
    const response = await previewPost(
      jsonRequest("POST", { url: "https://example.com/blog" }, PREVIEW_URL),
    );
    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe("NO_RECIPE_FOUND");

    const check = await listGet(new Request("http://test/api/recipes"));
    expect(((await check.json()) as { recipes: unknown[] }).recipes).toHaveLength(0);
  });

  it("läuft komplett: Vorschau → bestehendes POST /api/recipes → Detail", async () => {
    // 1) Vorschau holen
    const previewResponse = await previewPost(
      jsonRequest("POST", { url: "https://example.com/rezept" }, PREVIEW_URL),
    );
    expect(previewResponse.status).toBe(200);
    const preview = (await previewResponse.json()) as {
      recipe: {
        title: string;
        description: string | null;
        defaultServings: string;
        servingsLabel: string;
        sourceUrl: string;
        sourceName: string | null;
        ingredients: Array<{
          rawText: string;
          quantity: string | null;
          unit: string | null;
          ingredientName: string;
          preparation: string | null;
          isOptional: boolean;
        }>;
        steps: Array<{ text: string }>;
      };
    };

    // 2) Wie im Editor: Vorschau → recipeInput-Form (ingredientLines)
    // M1-Schema: optionale Textfelder als String ("" wird zu null),
    // Menge als String ("" wird zu null) – nie null als Eingabe.
    const saveBody = {
      title: preview.recipe.title,
      description: preview.recipe.description ?? "",
      defaultServings: preview.recipe.defaultServings,
      servingsLabel: preview.recipe.servingsLabel,
      sourceUrl: preview.recipe.sourceUrl,
      sourceName: preview.recipe.sourceName ?? "",
      ingredientLines: preview.recipe.ingredients.map((line) => ({
        rawText: line.rawText,
        quantity: line.quantity ?? "",
        unit: line.unit ?? "",
        ingredientName: line.ingredientName,
        preparation: line.preparation ?? "",
        isOptional: line.isOptional,
      })),
      steps: preview.recipe.steps,
    };

    const { POST: createPost } = await import("@/app/api/recipes/route");
    const createResponse = await createPost(
      jsonRequest("POST", saveBody, "http://test/api/recipes"),
    );
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as {
      recipe: { id: string };
    };
    const createdId = created.recipe.id;
    expect(createdId).toMatch(/^[0-9a-f-]{36}$/);

    // 3) Detail abrufen – Haushaltszugehörigkeit prüfen
    const { GET: detailGet } = await import("@/app/api/recipes/[id]/route");
    const detailResponse = await detailGet(
      new Request(`http://test/api/recipes/${createdId}`),
      { params: Promise.resolve({ id: createdId }) },
    );
    expect(detailResponse.status).toBe(200);
    const detail = (await detailResponse.json()) as {
      recipe: { id: string; title: string; ingredientLines: unknown[] };
    };
    expect(detail.recipe.id).toBe(createdId);
    expect(detail.recipe.title).toBe("Import-Testrezept");
    expect(detail.recipe.ingredientLines).toHaveLength(6);

    // Rezepte-Datensatz gehört dem angemeldeten Benutzer:
    const { getDb } = await import("@/server/db");
    const { recipes } = await import("@/server/db/schema");
    const rows = await getDb()
      .select()
      .from(recipes)
      .where(eq(recipes.id, createdId));
    expect(rows).toHaveLength(1);
    expect(rows[0].createdBy).toBe(user.id);
  });
});
