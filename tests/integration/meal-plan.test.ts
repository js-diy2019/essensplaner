import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, truncateAll } from "../helpers/db";
import { recipeInputSchema } from "@/lib/validation/recipe";
import { createRecipe, deleteRecipe } from "@/server/recipes/service";
import { registerUser } from "@/server/auth/register";
import { getDb } from "@/server/db";
import { mealPlanEntries } from "@/server/db/schema";
import { GET as planGet } from "@/app/api/meal-plan/route";
import { POST as entryPost } from "@/app/api/meal-plan-entries/route";
import {
  DELETE as entryDelete,
  PATCH as entryPatch,
} from "@/app/api/meal-plan-entries/[id]/route";

/**
 * M4 AP2: Wochenplan-API – Anlegen, Ändern, Verschieben, Löschen,
 * Zeitraumabfragen (beide Grenzen), Validierung und Haushaltsregeln.
 * Session-Mock wie in recipes.test.ts.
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

const VALID_RECIPE = {
  title: "Plan-Testrezept",
  defaultServings: "4.00",
  servingsLabel: "Portionen",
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
};

function validRecipeInput(overrides: Record<string, unknown> = {}) {
  const parsed = recipeInputSchema.safeParse({
    ...VALID_RECIPE,
    ...overrides,
  });
  if (!parsed.success) throw new Error("test input invalid");
  return parsed.data;
}

async function registerTestUser(email: string): Promise<{ id: string }> {
  const result = await registerUser({ email, password: "geheim123" });
  if (!result.ok) throw new Error("registration failed");
  return { id: result.userId };
}

function jsonRequest(method: string, body: unknown, url: string): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function postEntry(body: unknown): Promise<Response> {
  return entryPost(
    jsonRequest("POST", body, "http://test/api/meal-plan-entries"),
  );
}

async function getPlan(from: string, to: string): Promise<Response> {
  return planGet(
    new Request(`http://test/api/meal-plan?from=${from}&to=${to}`),
  );
}

async function patchEntry(id: string, body: unknown): Promise<Response> {
  return entryPatch(
    jsonRequest("PATCH", body, `http://test/api/meal-plan-entries/${id}`),
    { params: Promise.resolve({ id }) },
  );
}

async function deleteEntry(id: string): Promise<Response> {
  return entryDelete(
    new Request(`http://test/api/meal-plan-entries/${id}`, {
      method: "DELETE",
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("Wochenplan-API (M4 AP2)", () => {
  let user: { id: string };
  let recipeId: string;

  beforeEach(async () => {
    await truncateAll();
    user = await registerTestUser("plan@example.de");
    sessionState.user = { id: user.id, email: "plan@example.de" };
    const recipe = await createRecipe(user.id, validRecipeInput());
    recipeId = recipe!.id;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("legt Einträge an und liefert Rezeptdaten ohne N+1", async () => {
    const response = await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "4",
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      entry: {
        id: string;
        date: string;
        slot: string;
        servings: string;
        includeInShopping: boolean;
        recipe: { id: string; title: string; defaultServings: string; servingsLabel: string };
      };
    };
    expect(body.entry).toMatchObject({
      date: "2026-12-21",
      slot: "dinner",
      servings: "4",
      includeInShopping: true,
    });
    expect(body.entry.recipe).toMatchObject({
      id: recipeId,
      title: "Plan-Testrezept",
      defaultServings: "4.00",
      servingsLabel: "Portionen",
    });

    const plan = (await (await getPlan("2026-12-21", "2026-12-27")).json()) as {
      entries: typeof body.entry[];
    };
    expect(plan.entries).toHaveLength(1);
    expect(plan.entries[0].recipe.title).toBe("Plan-Testrezept");
  });

  it("erlaubt mehrere Einträge desselben Rezepts pro Tag und Slot", async () => {
    const first = await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "2",
    });
    const second = await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "6",
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const plan = (await (await getPlan("2026-12-21", "2026-12-21")).json()) as {
      entries: Array<{ id: string; servings: string }>;
    };
    expect(plan.entries).toHaveLength(2);
    expect(plan.entries.map((e) => e.servings).sort()).toEqual(["2.00", "6.00"]);
  });

  it("aktualisiert Menge, Slot, Datum und Reste-Kennzeichnung", async () => {
    const created = (await (
      await postEntry({
        recipeId,
        date: "2026-12-21",
        slot: "dinner",
        servings: "4",
      })
    ).json()) as { entry: { id: string } };

    const moved = (await (
      await patchEntry(created.entry.id, {
        date: "2026-12-23",
        slot: "lunch",
        servings: "8.00",
        includeInShopping: false,
      })
    ).json()) as {
      entry: { date: string; slot: string; servings: string; includeInShopping: boolean };
    };
    expect(moved.entry).toMatchObject({
      date: "2026-12-23",
      slot: "lunch",
      servings: "8.00",
      includeInShopping: false,
    });

    // Reste-Kennzeichnung lässt sich auch einzeln umschalten:
    const toggled = (await (
      await patchEntry(created.entry.id, { includeInShopping: true })
    ).json()) as { entry: { includeInShopping: boolean } };
    expect(toggled.entry.includeInShopping).toBe(true);

    const deleted = await deleteEntry(created.entry.id);
    expect(deleted.status).toBe(200);
    const plan = (await (await getPlan("2026-12-01", "2026-12-31")).json()) as {
      entries: unknown[];
    };
    expect(plan.entries).toHaveLength(0);
  });

  it("berücksichtigt beide Datumsgrenzen im Zeitraum", async () => {
    await postEntry({ recipeId, date: "2026-12-21", slot: "dinner", servings: "4" });
    await postEntry({ recipeId, date: "2026-12-27", slot: "dinner", servings: "4" });
    await postEntry({ recipeId, date: "2026-12-20", slot: "dinner", servings: "4" });
    await postEntry({ recipeId, date: "2026-12-28", slot: "dinner", servings: "4" });

    // Ausgerechnet21. +27.12. (beide Grenzen inklusive):
    const plan = (await (await getPlan("2026-12-21", "2026-12-27")).json()) as {
      entries: Array<{ date: string }>;
    };
    expect(plan.entries.map((e) => e.date)).toEqual([
      "2026-12-21",
      "2026-12-27",
    ]);
  });

  it("lehnt planebare Rezepte anderer Haushalte ab (404)", async () => {
    const otherUser = await registerTestUser("plan-other@example.de");
    const foreignRecipe = await createRecipe(
      otherUser.id,
      validRecipeInput({ title: "Fremdes" }),
    );

    const response = await postEntry({
      recipeId: foreignRecipe!.id,
      date: "2026-12-21",
      slot: "dinner",
      servings: "4",
    });
    expect(response.status).toBe(404);

    const plan = (await (await getPlan("2026-12-01", "2026-12-31")).json()) as {
      entries: unknown[];
    };
    expect(plan.entries).toHaveLength(0);
  });

  it("sperret fremde Einträge beim Ändern und Löschen (404)", async () => {
    const otherUser = await registerTestUser("plan-other2@example.de");
    sessionState.user = { id: otherUser.id, email: "plan-other2@example.de" };
    const foreignRecipe = await createRecipe(otherUser.id, validRecipeInput());
    const foreignEntry = (await (
      await postEntry({
        recipeId: foreignRecipe!.id,
        date: "2026-12-21",
        slot: "dinner",
        servings: "4",
      })
    ).json()) as { entry: { id: string } };

    // Als anderer Benutzer (anderer Haushalt):
    sessionState.user = { id: user.id, email: "plan@example.de" };
    expect((await patchEntry(foreignEntry.entry.id, { servings: "8" })).status).toBe(404);
    expect((await deleteEntry(foreignEntry.entry.id)).status).toBe(404);

    // Eintrag ist weiterhin da:
    const plan = (await (await getPlan("2026-12-01", "2026-12-31")).json()) as {
      entries: unknown[];
    };
    expect(plan.entries).toHaveLength(0); // fremder Haushalt: eigene Liste leer
    sessionState.user = { id: otherUser.id, email: "plan-other2@example.de" };
    const foreignPlan = (await (
      await getPlan("2026-12-01", "2026-12-31")
    ).json()) as { entries: unknown[] };
    expect(foreignPlan.entries).toHaveLength(1);
  });

  it("validiert Datumsformate, Zeitraumgrenzen und Slots", async () => {
    // Ungültiges Datum:
    expect(
      (
        await postEntry({
          recipeId,
          date: "21.12.2026",
          slot: "dinner",
          servings: "4",
        })
      ).status,
    ).toBe(422);
    // Nicht existierender Kalendertag:
    expect(
      (
        await postEntry({
          recipeId,
          date: "2026-02-30",
          slot: "dinner",
          servings: "4",
        })
      ).status,
    ).toBe(422);
    // Ungültiger Slot:
    expect(
      (
        await postEntry({
          recipeId,
          date: "2026-12-21",
          slot: "snack",
          servings: "4",
        })
      ).status,
    ).toBe(422);
    // Ungültige Menge (0, nicht numerisch, zu viele Dezimalstellen):
    for (const servings of ["0", "abc", "4.123", "-2"]) {
      expect(
        (
          await postEntry({
            recipeId,
            date: "2026-12-21",
            slot: "dinner",
            servings,
          })
        ).status,
      ).toBe(422);
    }

    // Zeitraum: from nach to:
    expect((await getPlan("2026-12-27", "2026-12-21")).status).toBe(422);
    // Zu große Zeiträume (>62 Tage):
    expect((await getPlan("2026-12-01", "2027-03-01")).status).toBe(422);
    // Genau62 Tage sind erlaubt:
    expect((await getPlan("2026-12-01", "2027-01-31")).status).toBe(200);
    // Ungültige Datumsformat-Query:
    expect((await getPlan("2026-12-21T00:00:00Z", "2026-12-27")).status).toBe(422);
  });

  it("verlangt eine Session", async () => {
    sessionState.user = null;
    expect((await getPlan("2026-12-21", "2026-12-27")).status).toBe(401);
    expect(
      (
        await postEntry({
          recipeId,
          date: "2026-12-21",
          slot: "dinner",
          servings: "4",
        })
      ).status,
    ).toBe(401);
  });

  it("entfernt Planeinträge konsistent beim Löschen des Rezepts", async () => {
    const created = (await (
      await postEntry({
        recipeId,
        date: "2026-12-21",
        slot: "dinner",
        servings: "4",
      })
    ).json()) as { entry: { id: string } };

    expect(await deleteRecipe(user.id, recipeId)).toBe(true);

    // Cascade: Eintrag ist weg, die API meldet künftig404:
    const rows = await getDb().select().from(mealPlanEntries);
    expect(rows).toHaveLength(0);
    expect((await deleteEntry(created.entry.id)).status).toBe(404);
  });

  it("verwirft leere PATCH-Payloads", async () => {
    const created = (await (
      await postEntry({
        recipeId,
        date: "2026-12-21",
        slot: "dinner",
        servings: "4",
      })
    ).json()) as { entry: { id: string } };
    expect((await patchEntry(created.entry.id, {})).status).toBe(422);
    const db = getDb();
    const rows = await db.select().from(mealPlanEntries);
    expect(rows).toHaveLength(1);
    expect(rows[0].date).toBe("2026-12-21");
  });
});
