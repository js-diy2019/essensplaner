import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, truncateAll } from "../helpers/db";
import { recipeInputSchema } from "@/lib/validation/recipe";
import { createRecipe, updateRecipe } from "@/server/recipes/service";
import { registerUser } from "@/server/auth/register";
import { GET as listsGet, POST as listsPost } from "@/app/api/shopping-lists/route";
import { GET as listGet } from "@/app/api/shopping-lists/[id]/route";
import { POST as entryPost } from "@/app/api/meal-plan-entries/route";
import { POST as regeneratePost } from "@/app/api/shopping-lists/[id]/regenerate/route";
import { POST as itemPost } from "@/app/api/shopping-lists/[id]/items/route";
import {
  DELETE as itemDelete,
  PATCH as itemPatch,
} from "@/app/api/shopping-lists/[id]/items/[itemId]/route";
import { POST as sharePost } from "@/app/api/shopping-lists/[id]/share/route";
import { GET as sharedGet } from "@/app/api/shared/shopping-lists/[token]/route";

/**
 * M4 AP7: Shopping-API – Generierung, Snapshot-Verhalten, Neu berechnen,
 * Abhaken, manuelle Posten, Kategorien, Validierung und Haushaltsregeln.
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
  title: "Einkaufs-Testrezept",
  defaultServings: "4.00",
  servingsLabel: "Portionen",
  ingredientLines: [
    {
      rawText: "250 g Mehl, gesiebt",
      quantity: "250",
      unit: "g",
      ingredientName: "Mehl",
      preparation: "gesiebt",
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

async function generate(from: string, to: string): Promise<Response> {
  return listsPost(
    jsonRequest(
      "POST",
      { from, to },
      "http://test/api/shopping-lists",
    ),
  );
}

type ListBody = {
  list: {
    id: string;
    title: string;
    startDate: string;
    endDate: string;
    items: Array<{
      id: string;
      kind: string;
      displayName: string;
      rawText: string | null;
      quantity: string | null;
      unit: string | null;
      category: string;
      position: number;
      checked: boolean;
      checkedAt: Date | null;
      source: Array<{
        recipeId: string;
        ingredientRawText: string;
        scaledQuantity: string | null;
        ingredientName: string | null;
        preparation: string | null;
        planEntryId: string;
        planDate: string;
      }> | null;
    }>;
  };
};

async function getList(id: string): Promise<ListBody> {
  const response = await listGet(
    new Request(`http://test/api/shopping-lists/${id}`),
    { params: Promise.resolve({ id }) },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as ListBody;
}

async function postEntry(body: unknown): Promise<Response> {
  return entryPost(
    jsonRequest("POST", body, "http://test/api/meal-plan-entries"),
  );
}

describe("Shopping-API (M4 AP7)", () => {
  let userId: string;
  let recipeId: string;

  beforeEach(async () => {
    await truncateAll();
    const user = await registerTestUser(`shop-${Date.now()}@example.de`);
    userId = user.id;
    sessionState.user = { id: user.id, email: "shop@example.de" };
    const recipe = await createRecipe(userId, validRecipeInput());
    recipeId = recipe!.id;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("verweigert Zugriff ohne Session", async () => {
    sessionState.user = null;
    expect((await listsGet()).status).toBe(401);
    expect(
      (await listsPost(
        jsonRequest("POST", { from: "2026-12-21", to: "2026-12-27" }, "http://test/api/shopping-lists"),
      )).status,
    ).toBe(401);
  });

  it("erzeugt eine Liste mit aggregiertem, kategorisiertem Snapshot", async () => {
    await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "4",
    });
    await postEntry({
      recipeId,
      date: "2026-12-22",
      slot: "lunch",
      servings: "4",
    });

    const response = await generate("2026-12-21", "2026-12-27");
    expect(response.status).toBe(201);
    const body = (await response.json()) as ListBody;

    expect(body.list.startDate).toBe("2026-12-21");
    expect(body.list.endDate).toBe("2026-12-27");
    expect(body.list.items).toHaveLength(1);

    const item = body.list.items[0];
    expect(item).toMatchObject({
      kind: "generated",
      displayName: "Mehl",
      rawText: "250 g Mehl, gesiebt",
      quantity: "500.000",
      unit: "g",
      category: "Vorrat & Trockenwaren",
      position: 1,
      checked: false,
    });
    expect(item.source).toHaveLength(2);
    expect(item.source?.[0]).toMatchObject({
      recipeId,
      ingredientRawText: "250 g Mehl, gesiebt",
      scaledQuantity: "250",
      ingredientName: "Mehl",
      preparation: "gesiebt",
      planDate: "2026-12-21",
    });
  });

  it("skaliert exakt nach Portionsen des Eintrags", async () => {
    await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "6",
    });
    const response = await generate("2026-12-21", "2026-12-27");
    const body = (await response.json()) as ListBody;
    // 250 g * 6/4 = 375 g
    expect(body.list.items[0].quantity).toBe("375.000");
    expect(body.list.items[0].source?.[0].scaledQuantity).toBe("375");
  });

  it("lässt Einträge mit „Reste – nicht erneut einkaufen“ außen vor", async () => {
    await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "4",
      includeInShopping: false,
    });
    const response = await generate("2026-12-21", "2026-12-27");
    const body = (await response.json()) as ListBody;
    expect(body.list.items).toHaveLength(0);
  });

  it("hält Snapshots stabil und berechnet nur auf Bestätigung neu", async () => {
    await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "4",
    });
    const created = (await (await generate("2026-12-21", "2026-12-27")).json()) as ListBody;
    const listId = created.list.id;

    // Rezept ändern (neue Zutat): Snapshot bleibt unberührt.
    await updateRecipe(userId, recipeId, validRecipeInput({
      ingredientLines: [
        {
          rawText: "500 g Mehl",
          quantity: "500",
          unit: "g",
          ingredientName: "Mehl",
          preparation: "",
          isOptional: false,
        },
      ],
    }));

    const unchanged = await getList(listId);
    expect(unchanged.list.items[0].quantity).toBe("250.000");
    expect(unchanged.list.items[0].rawText).toBe("250 g Mehl, gesiebt");

    // Abhaken, dann neu berechnen: Häkchen weg, Menge neu.
    await itemPatch(
      jsonRequest(
        "PATCH",
        { checked: true },
        `http://test/api/shopping-lists/${listId}/items/${unchanged.list.items[0].id}`,
      ),
      { params: Promise.resolve({ id: listId, itemId: unchanged.list.items[0].id }) },
    );

    const regenResponse = await regeneratePost(
      new Request(`http://test/api/shopping-lists/${listId}/regenerate`, { method: "POST" }),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(regenResponse.status).toBe(200);

    const regenerated = await getList(listId);
    expect(regenerated.list.items).toHaveLength(1);
    expect(regenerated.list.items[0].quantity).toBe("500.000");
    expect(regenerated.list.items[0].checked).toBe(false);
  });

  it("bewahrt manuelle Posten beim Neuberechnen", async () => {
    await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "4",
    });
    const created = (await (await generate("2026-12-21", "2026-12-27")).json()) as ListBody;
    const listId = created.list.id;

    const addResponse = await itemPost(
      jsonRequest(
        "POST",
        { displayName: "Küchenrolle", category: "Sonstiges" },
        `http://test/api/shopping-lists/${listId}/items`,
      ),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(addResponse.status).toBe(201);
    const manual = (await addResponse.json()) as { item: { id: string; kind: string } };
    expect(manual.item.kind).toBe("manual");

    const regenResponse = await regeneratePost(
      new Request(`http://test/api/shopping-lists/${listId}/regenerate`, { method: "POST" }),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(regenResponse.status).toBe(200);

    const after = await getList(listId);
    const kinds = after.list.items.map((item) => item.kind).sort();
    expect(kinds).toEqual(["generated", "manual"]);
  });

  it("hakt Posten ab, korrigiert Kategorien und löscht", async () => {
    await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "4",
    });
    const created = (await (await generate("2026-12-21", "2026-12-27")).json()) as ListBody;
    const listId = created.list.id;
    const itemId = created.list.items[0].id;

    const patchResponse = await itemPatch(
      jsonRequest(
        "PATCH",
        { checked: true, category: "Getränke" },
        `http://test/api/shopping-lists/${listId}/items/${itemId}`,
      ),
      { params: Promise.resolve({ id: listId, itemId }) },
    );
    expect(patchResponse.status).toBe(200);
    const patched = (await patchResponse.json()) as {
      item: { checked: boolean; checkedAt: Date | null; category: string };
    };
    expect(patched.item.checked).toBe(true);
    expect(patched.item.checkedAt).toBeTruthy();
    expect(patched.item.category).toBe("Getränke");

    // Fortschritt in der Übersicht:
    const lists = (await (await listsGet()).json()) as {
      lists: Array<{ id: string; itemCount: number; checkedCount: number }>;
    };
    const summary = lists.lists.find((entry) => entry.id === listId);
    expect(summary).toMatchObject({ itemCount: 1, checkedCount: 1 });

    const deleteResponse = await itemDelete(
      new Request(`http://test/api/shopping-lists/${listId}/items/${itemId}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: listId, itemId }) },
    );
    expect(deleteResponse.status).toBe(200);
    const after = await getList(listId);
    expect(after.list.items).toHaveLength(0);
  });

  it("gibt fremden Haushalten einheitlich 404", async () => {
    const created = (await (await generate("2026-12-21", "2026-12-27")).json()) as ListBody;
    const listId = created.list.id;

    const other = await registerTestUser(`other-${Date.now()}@example.de`);
    sessionState.user = { id: other.id, email: "other@example.de" };

    const detail = await listGet(
      new Request(`http://test/api/shopping-lists/${listId}`),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(detail.status).toBe(404);

    const regen = await regeneratePost(
      new Request(`http://test/api/shopping-lists/${listId}/regenerate`, { method: "POST" }),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(regen.status).toBe(404);

    const patch = await itemPatch(
      jsonRequest("PATCH", { checked: true }, "http://test/x"),
      { params: Promise.resolve({ id: listId, itemId: "fremd" }) },
    );
    expect(patch.status).toBe(404);
  });

  it("validiert Zeitraum und Änderungen (422)", async () => {
    const inverted = await generate("2026-12-27", "2026-12-21");
    expect(inverted.status).toBe(422);

    const tooWide = await generate("2026-12-01", "2027-03-01");
    expect(tooWide.status).toBe(422);

    const created = (await (await generate("2026-12-21", "2026-12-27")).json()) as ListBody;
    const listId = created.list.id;

    const emptyPatch = await itemPatch(
      jsonRequest("PATCH", {}, `http://test/api/shopping-lists/${listId}/items/x`),
      { params: Promise.resolve({ id: listId, itemId: "x" }) },
    );
    expect(emptyPatch.status).toBe(422);

    const badQuantity = await itemPost(
      jsonRequest(
        "POST",
        { displayName: "Quark", quantity: "viele" },
        `http://test/api/shopping-lists/${listId}/items`,
      ),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(badQuantity.status).toBe(422);
  });

  it("teilt Listen nur lesend über den Share-Token (M4 AP9)", async () => {
    await postEntry({
      recipeId,
      date: "2026-12-21",
      slot: "dinner",
      servings: "4",
    });
    const created = (await (
      await generate("2026-12-21", "2026-12-27")
    ).json()) as ListBody;
    const listId = created.list.id;

    // Share aktivieren:
    const shareResponse = await sharePost(
      jsonRequest(
        "POST",
        { enabled: true },
        `http://test/api/shopping-lists/${listId}/share`,
      ),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(shareResponse.status).toBe(200);
    const share = (await shareResponse.json()) as { shareToken: string };
    expect(share.shareToken).toMatch(/^[a-f0-9]{64}$/);

    // Öffentlich lesbar – OHNE Session:
    sessionState.user = null;
    const sharedResponse = await sharedGet(
      new Request(`http://test/api/shared/shopping-lists/${share.shareToken}`),
      { params: Promise.resolve({ token: share.shareToken }) },
    );
    expect(sharedResponse.status).toBe(200);
    const shared = (await sharedResponse.json()) as ListBody;
    expect(shared.list.items).toHaveLength(1);
    expect(shared.list.items[0].displayName).toBe("Mehl");

    // Ungültiger Token ist einheitlich „nicht gefunden“:
    const invalid = await sharedGet(
      new Request("http://test/api/shared/shopping-lists/abc"),
      { params: Promise.resolve({ token: "abc" }) },
    );
    expect(invalid.status).toBe(404);

    // Nur der eigene Haushalt darf den Share umschalten:
    const other = await registerTestUser(`share-${Date.now()}@example.de`);
    sessionState.user = { id: other.id, email: "share@example.de" };
    const foreignToggle = await sharePost(
      jsonRequest(
        "POST",
        { enabled: false },
        `http://test/api/shopping-lists/${listId}/share`,
      ),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(foreignToggle.status).toBe(404);

    // Eigener User deaktiviert den Share → öffentliche Ansicht weg:
    sessionState.user = { id: userId, email: "shop@example.de" };
    const off = await sharePost(
      jsonRequest(
        "POST",
        { enabled: false },
        `http://test/api/shopping-lists/${listId}/share`,
      ),
      { params: Promise.resolve({ id: listId }) },
    );
    expect(off.status).toBe(200);
    expect(((await off.json()) as { shareToken: string | null }).shareToken).toBeNull();

    sessionState.user = null;
    const gone = await sharedGet(
      new Request(`http://test/api/shared/shopping-lists/${share.shareToken}`),
      { params: Promise.resolve({ token: share.shareToken }) },
    );
    expect(gone.status).toBe(404);
  });
});
