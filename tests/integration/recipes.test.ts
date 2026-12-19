import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq, sql } from "drizzle-orm";

// Session-Mock (vi.hoisted, weil vi.mock vor allen Imports ausgeführt wird):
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

import { getDb } from "@/server/db";
import {
  recipeIngredientLines,
  recipeSteps,
  recipes,
} from "@/server/db/schema";
import { registerUser } from "@/server/auth/register";
import { resetRateLimits } from "@/server/auth/rate-limit";
import { GET as listGet, POST as listPost } from "@/app/api/recipes/route";
import {
  DELETE as itemDelete,
  GET as itemGet,
  PATCH as itemPatch,
} from "@/app/api/recipes/[id]/route";
import { closeDb, truncateAll } from "../helpers/db";

const sampleRecipe = {
  title: "Kaiserschmarrn",
  description: "Süßes Hauptgericht",
  defaultServings: 4,
  servingsLabel: "Portionen",
  sourceUrl: "https://example.de/rezept",
  sourceName: "Kochbuch",
  ingredientLines: [
    { quantity: "250", unit: "g", ingredientName: "Mehl" },
    { quantity: "4", ingredientName: "Eier" },
  ],
  steps: [{ text: "Teig verrühren." }, { text: "In der Pfanne braten." }],
};

type UserCtx = { id: string; email: string };

async function createUser(email: string): Promise<UserCtx> {
  const result = await registerUser({ email, password: "geheim123" });
  if (!result.ok) throw new Error(`registration failed: ${result.code}`);
  return { id: result.userId, email: email.toLowerCase() };
}

function jsonRequest(
  method: string,
  body: unknown,
  url = "http://test/api/recipes",
): Request {
  const init: RequestInit = {
    method,
    headers: { "content-type": "application/json" },
  };
  // GET/HEAD dürfen laut Spec keinen Body haben.
  if (method !== "GET" && method !== "HEAD" && body !== undefined) {
    init.body = JSON.stringify(body);
  }
  return new Request(url, init);
}

async function createRecipeAs(
  user: UserCtx,
  payload: unknown = sampleRecipe,
): Promise<{ id: string; status: number }> {
  sessionState.user = user;
  // M3: Die Tests legen bewusst mehrfach dieselbe Quell-URL an – das
  // pro Anfrage gesetzte Flag erlaubt die Kopie (wird nie persistiert).
  const response = await listPost(
    jsonRequest("POST", {
      allowDuplicateSource: true,
      ...(payload as Record<string, unknown>),
    }),
  );
  const body = await response.json();
  return { id: body.recipe?.id, status: response.status };
}

beforeAll(() => {
  expect(process.env.DATABASE_URL).toBe(process.env.TEST_DATABASE_URL);
});

beforeEach(async () => {
  await truncateAll();
  resetRateLimits();
  sessionState.user = null;
});

afterAll(async () => {
  await closeDb();
});

describe("Rezept-API", () => {
  it("legt ein Rezept mit Zutaten und Schritten an", async () => {
    const user = await createUser("a@example.de");
    const { id, status } = await createRecipeAs(user);
    expect(status).toBe(201);

    sessionState.user = user;
    const response = await itemGet(jsonRequest("GET", null, `http://test/api/recipes/${id}`), {
      params: Promise.resolve({ id }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.recipe.title).toBe("Kaiserschmarrn");
    expect(body.recipe.ingredientLines).toHaveLength(2);
    expect(body.recipe.steps).toHaveLength(2);
    expect(body.recipe.ingredientLines[0].ingredientName).toBe("Mehl");
    expect(body.recipe.ingredientLines[1].ingredientName).toBe("Eier");
  });

  it("listet nur Rezepte des eigenen Haushalts, sortiert nach Änderung", async () => {
    const userA = await createUser("a@example.de");
    const userB = await createUser("b@example.de");

    await createRecipeAs(userA, { ...sampleRecipe, title: "A1" });
    await createRecipeAs(userA, { ...sampleRecipe, title: "A2" });
    await createRecipeAs(userB, { ...sampleRecipe, title: "B1" });

    sessionState.user = userA;
    const response = await listGet(jsonRequest("GET", null));
    const body = await response.json();
    const titles = body.recipes.map((r: { title: string }) => r.title);
    expect(titles).toHaveLength(2);
    expect(titles).not.toContain("B1");
    // Sortierung nach letzter Änderung (desc):
    expect(titles[0]).toBe("A2");
  });

  it("aktualisiert ein Rezept vollständig und übernimmt die Reihenfolge", async () => {
    const user = await createUser("a@example.de");
    const { id } = await createRecipeAs(user);

    sessionState.user = user;
    const response = await itemPatch(
      jsonRequest(
        "PATCH",
        {
          ...sampleRecipe,
          title: "Kaiserschmarrn neu",
          defaultServings: 6,
          ingredientLines: [
            { quantity: "4", ingredientName: "Eier" },
            { quantity: "250", unit: "g", ingredientName: "Mehl" },
            { ingredientName: "Zucker" },
          ],
          steps: [{ text: "Eier schaumig." }, { text: "Mehl unterheben." }],
        },
        `http://test/api/recipes/${id}`,
      ),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.recipe.title).toBe("Kaiserschmarrn neu");
    expect(body.recipe.defaultServings).toBe("6.00");

    // Reihenfolge der Zutaten:
    expect(
      body.recipe.ingredientLines.map(
        (l: { ingredientName: string }) => l.ingredientName,
      ),
    ).toEqual(["Eier", "Mehl", "Zucker"]);
    // Reihenfolge der Schritte:
    expect(
      body.recipe.steps.map((s: { text: string }) => s.text),
    ).toEqual(["Eier schaumig.", "Mehl unterheben."]);

    // Auch nach erneutem Lesen stabil:
    const again = await itemGet(
      jsonRequest("GET", null, `http://test/api/recipes/${id}`),
      { params: Promise.resolve({ id }) },
    );
    const againBody = await again.json();
    expect(
      againBody.recipe.ingredientLines.map(
        (l: { position: number; ingredientName: string }) =>
          `${l.position}:${l.ingredientName}`,
      ),
    ).toEqual(["0:Eier", "1:Mehl", "2:Zucker"]);
  });

  it("löscht ein Rezept und alle abhängigen Datensätze", async () => {
    const user = await createUser("a@example.de");
    const { id } = await createRecipeAs(user);

    const db = getDb();
    const beforeLines = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(recipeIngredientLines)
      .where(eq(recipeIngredientLines.recipeId, id));
    expect(beforeLines[0].n).toBe(2);

    sessionState.user = user;
    const response = await itemDelete(
      jsonRequest("DELETE", null, `http://test/api/recipes/${id}`),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);

    const remainingRecipes = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(recipes);
    const remainingLines = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(recipeIngredientLines);
    const remainingSteps = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(recipeSteps);
    expect(remainingRecipes[0].n).toBe(0);
    expect(remainingLines[0].n).toBe(0);
    expect(remainingSteps[0].n).toBe(0);
  });

  it("lehnt anonymen Zugriff mit 401 ab", async () => {
    sessionState.user = null;
    expect((await listGet(jsonRequest("GET", null))).status).toBe(401);
    expect(
      (
        await listPost(jsonRequest("POST", sampleRecipe))
      ).status,
    ).toBe(401);

    const id = "00000000-0000-4000-8000-000000000000";
    expect(
      (
        await itemGet(jsonRequest("GET", null, `http://test/api/recipes/${id}`), {
          params: Promise.resolve({ id }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await itemPatch(
          jsonRequest("PATCH", sampleRecipe, `http://test/api/recipes/${id}`),
          { params: Promise.resolve({ id }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await itemDelete(
          jsonRequest("DELETE", null, `http://test/api/recipes/${id}`),
          { params: Promise.resolve({ id }) },
        )
      ).status,
    ).toBe(401);
  });

  it("gibt für fremde Rezepte einheitlich 404 (lesen, ändern, löschen)", async () => {
    const userA = await createUser("a@example.de");
    const userB = await createUser("b@example.de");
    const { id } = await createRecipeAs(userA);

    sessionState.user = userB;
    const read = await itemGet(
      jsonRequest("GET", null, `http://test/api/recipes/${id}`),
      { params: Promise.resolve({ id }) },
    );
    expect(read.status).toBe(404);

    const patch = await itemPatch(
      jsonRequest("PATCH", { ...sampleRecipe, title: "hack" }, `http://test/api/recipes/${id}`),
      { params: Promise.resolve({ id }) },
    );
    expect(patch.status).toBe(404);

    const del = await itemDelete(
      jsonRequest("DELETE", null, `http://test/api/recipes/${id}`),
      { params: Promise.resolve({ id }) },
    );
    expect(del.status).toBe(404);

    // Rezept von A ist weiterhin da:
    sessionState.user = userA;
    const still = await itemGet(
      jsonRequest("GET", null, `http://test/api/recipes/${id}`),
      { params: Promise.resolve({ id }) },
    );
    expect(still.status).toBe(200);
  });

  it("gibt für unbekannte IDs 404 zurück", async () => {
    const user = await createUser("a@example.de");
    sessionState.user = user;
    const id = "00000000-0000-4000-8000-000000000000";
    const response = await itemGet(
      jsonRequest("GET", null, `http://test/api/recipes/${id}`),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(404);
  });

  it("validiert Eingaben serverseitig (422 mit Feldfehlern)", async () => {
    const user = await createUser("a@example.de");
    sessionState.user = user;

    const empty = await listPost(
      jsonRequest("POST", {
        ...sampleRecipe,
        ingredientLines: [],
        steps: [],
      }),
    );
    expect(empty.status).toBe(422);
    const body = await empty.json();
    expect(Object.keys(body.error.fields)).toEqual(
      expect.arrayContaining(["ingredientLines", "steps"]),
    );

    const badServings = await listPost(
      jsonRequest("POST", { ...sampleRecipe, defaultServings: 0 }),
    );
    expect(badServings.status).toBe(422);

    // Nichts wurde gespeichert:
    const db = getDb();
    const all = await db.select().from(recipes);
    expect(all).toHaveLength(0);
  });

  it("lässt bei einem Fehler in der verschachtelten Schreiboperation nichts zurück", async () => {
    const user = await createUser("a@example.de");
    sessionState.user = user;
    const db = getDb();

    // Trigger, der das Einfügen eines Schritts mit Text FAIL_ME verhindert –
    // so schlägt die innere Schreiboperation fehl, nachdem Rezept und
    // Zutaten bereits eingefügt wurden.
    await db.execute(`
      CREATE OR REPLACE FUNCTION test_fail_step() RETURNS trigger AS $$
      BEGIN
        IF NEW.text = 'FAIL_ME' THEN
          RAISE EXCEPTION 'test-trigger';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await db.execute(
      "CREATE TRIGGER test_fail_step_trigger BEFORE INSERT ON recipe_steps FOR EACH ROW EXECUTE FUNCTION test_fail_step()",
    );

    try {
      const response = await listPost(
        jsonRequest("POST", {
          ...sampleRecipe,
          steps: [{ text: "erster Schritt" }, { text: "FAIL_ME" }],
        }),
      );
      // Handler fängt den Fehler und antwortet mit 500:
      expect(response.status).toBe(500);

      // Kein unvollständiges Rezept zurückgeblieben:
      const recipeRows = await db.select().from(recipes);
      const lineRows = await db.select().from(recipeIngredientLines);
      const stepRows = await db.select().from(recipeSteps);
      expect(recipeRows).toHaveLength(0);
      expect(lineRows).toHaveLength(0);
      expect(stepRows).toHaveLength(0);
    } finally {
      await db.execute("DROP TRIGGER IF EXISTS test_fail_step_trigger ON recipe_steps");
      await db.execute("DROP FUNCTION IF EXISTS test_fail_step()");
    }
  });
});
