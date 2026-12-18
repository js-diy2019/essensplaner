import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, truncateAll } from "../helpers/db";
import { recipeInputSchema } from "@/lib/validation/recipe";
import {
  createRecipe,
  getRecipe,
  listRecipes,
  setRecipeFavorite,
} from "@/server/recipes/service";
import { registerUser } from "@/server/auth/register";
import { GET as listGet } from "@/app/api/recipes/route";
import {
  DELETE as favoriteDelete,
  PUT as favoritePut,
} from "@/app/api/recipes/[id]/favorite/route";

/**
 * M3 AP5: Suche/Filter (q, tag, favorite) und persönliche Favoriten.
 * Session-Mock (vi.hoisted, weil vi.mock vor allen Imports ausgeführt wird):
 */
const sessionState = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
}));
vi.mock("@/server/auth/session", () => ({
  getSessionUser: async () => sessionState.user,
}));

const VALID_RECIPE = {
  title: "Favoriten-Test",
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

function jsonRequest(method: string, url: string): Request {
  return new Request(url, { method });
}

function favoriteRequest(method: string, id: string): [Request, { params: Promise<{ id: string }> }] {
  return [
    jsonRequest(method, `http://test/api/recipes/${id}/favorite`),
    { params: Promise.resolve({ id }) },
  ];
}

describe("Suche, Filter und Favoriten (M3)", () => {
  beforeEach(async () => {
    await truncateAll();
    sessionState.user = null;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("sucht über Titel, Beschreibung und Zutatennamen case-insensitiv", async () => {
    const user = await registerTestUser("s1@example.de");
    const byTitle = await createRecipe(
      user.id,
      validRecipeInput({ title: "Kürbissuppe" }),
    );
    const byDescription = await createRecipe(
      user.id,
      validRecipeInput({
        title: "Anderes",
        description: "Ein tolles Gericht mit Ofenkartoffeln",
      }),
    );
    const byIngredient = await createRecipe(
      user.id,
      validRecipeInput({
        title: "Drittes",
        ingredientLines: [
          {
            rawText: "",
            quantity: "1",
            unit: "EL",
            ingredientName: "Kokosöl",
            preparation: "",
            isOptional: false,
          },
        ],
      }),
    );
    void byDescription;
    void byIngredient;

    const q1 = await listRecipes(user.id, { q: "KÜRBIS" });
    expect(q1.map((r) => r.id)).toEqual([byTitle!.id]);

    const q2 = await listRecipes(user.id, { q: "ofenkartoffeln" });
    expect(q2).toHaveLength(1);
    expect(q2[0].title).toBe("Anderes");

    const q3 = await listRecipes(user.id, { q: "kokosöl" });
    expect(q3).toHaveLength(1);
    expect(q3[0].title).toBe("Drittes");
  });

  it("maskiert LIKE-Sonderzeichen in Benutzereingaben", async () => {
    const user = await registerTestUser("s2@example.de");
    await createRecipe(
      user.id,
      validRecipeInput({ title: "Schnell mit 100% Liebe" }),
    );
    const plain = await createRecipe(
      user.id,
      validRecipeInput({ title: "Ganz normal" }),
    );

    // Literalprozent-Treffer:
    expect(await listRecipes(user.id, { q: "100%" })).toHaveLength(1);
    // Platzhalter-Wirkung: „%“ allein findet nur Titel mit literal %:
    const all = await listRecipes(user.id, { q: "%" });
    expect(all.map((r) => r.title)).toEqual(["Schnell mit 100% Liebe"]);
    // Unterstrich als Literal:
    await createRecipe(user.id, validRecipeInput({ title: "a_b" }));
    expect(await listRecipes(user.id, { q: "a_b" })).toHaveLength(1);
    expect(await listRecipes(user.id, { q: "axb" })).toHaveLength(0);
    void plain;
  });

  it("verweigert keine Duplikate, auch wenn mehrere Zutatenzeilen passen", async () => {
    const user = await registerTestUser("s3@example.de");
    await createRecipe(
      user.id,
      validRecipeInput({
        title: "Doppelte Zutaten",
        ingredientLines: [
          { rawText: "", quantity: "1", unit: "", ingredientName: "Salz", preparation: "", isOptional: false },
          { rawText: "", quantity: "2", unit: "EL", ingredientName: "Salzwasser", preparation: "", isOptional: false },
          { rawText: "", quantity: "3", unit: "g", ingredientName: "Meersalz", preparation: "", isOptional: false },
        ],
      }),
    );
    const hits = await listRecipes(user.id, { q: "salz" });
    expect(hits).toHaveLength(1);
  });

  it("filtert nach Tag exakt normalisiert und bleibt haushaltsbegrenzt", async () => {
    const user1 = await registerTestUser("s4@example.de");
    const tagged = await createRecipe(
      user1.id,
      validRecipeInput({ title: "Veganes", tags: ["Vegan"] }),
    );
    await createRecipe(user1.id, validRecipeInput({ title: "Klassisches" }));

    // Andere Schreibweisen finden denselben normalisierten Tag:
    for (const tag of ["VEGAN", " Vegan ", "vegan"]) {
      const hits = await listRecipes(user1.id, { tag });
      expect(hits.map((r) => r.id)).toEqual([tagged!.id]);
    }
    // Unbekanntes Tag:
    expect(await listRecipes(user1.id, { tag: "schnell" })).toHaveLength(0);

    // Haushaltsgrenze: Rezepte anderer Benutzer tauchen nie auf.
    const user2 = await registerTestUser("s5@example.de");
    await createRecipe(
      user2.id,
      validRecipeInput({ title: "Fremdes", tags: ["Vegan"] }),
    );
    const foreign = await listRecipes(user1.id, { q: "Fremdes" });
    expect(foreign).toHaveLength(0);
  });

  it("kombiniert q, tag und favorite als UND-Filter", async () => {
    const user = await registerTestUser("s6@example.de");
    const wanted = await createRecipe(
      user.id,
      validRecipeInput({ title: "Linsensuppe schnell", tags: ["Schnell"] }),
    );
    const other = await createRecipe(
      user.id,
      validRecipeInput({ title: "Linseneintopf langsam", tags: ["Schnell"] }),
    );
    const untagged = await createRecipe(
      user.id,
      validRecipeInput({ title: "Linsensuppe" }),
    );
    await setRecipeFavorite(user.id, wanted!.id, true);

    const combined = await listRecipes(user.id, {
      q: "linsen",
      tag: "schnell",
      favoriteOnly: true,
    });
    expect(combined.map((r) => r.id)).toEqual([wanted!.id]);

    // Ohne Favoritenfilter beide Linsen-Schnell-Gerichte:
    const both = await listRecipes(user.id, { q: "linsen", tag: "schnell" });
    expect(both).toHaveLength(2);
    void other;
    void untagged;

    // Leere Filter werden ignoriert (volle Liste):
    const unfiltered = await listRecipes(user.id, { q: "  ", tag: "" });
    expect(unfiltered).toHaveLength(3);
  });

  it("liefert isFavorite in Liste und Detail", async () => {
    const user = await registerTestUser("s7@example.de");
    const recipe = await createRecipe(
      user.id,
      validRecipeInput({ title: "Markierung" }),
    );

    let list = await listRecipes(user.id);
    expect(list[0].isFavorite).toBe(false);

    await setRecipeFavorite(user.id, recipe!.id, true);
    list = await listRecipes(user.id);
    expect(list[0].isFavorite).toBe(true);

    const detail = await getRecipe(user.id, recipe!.id);
    expect(detail?.isFavorite).toBe(true);
  });

  describe("PUT/DELETE /api/recipes/[id]/favorite", () => {
    it("ist idempotent und liefert { isFavorite }", async () => {
      const user = await registerTestUser("s8@example.de");
      sessionState.user = { id: user.id, email: "s8@example.de" };
      const recipe = await createRecipe(
        user.id,
        validRecipeInput({ title: "Favoriten-Route" }),
      );

      const put1 = await favoritePut(...favoriteRequest("PUT", recipe!.id));
      expect(put1.status).toBe(200);
      expect((await put1.json()).isFavorite).toBe(true);
      // Zweiter PUT: gleiches Ergebnis (idempotent):
      const put2 = await favoritePut(...favoriteRequest("PUT", recipe!.id));
      expect((await put2.json()).isFavorite).toBe(true);

      const del1 = await favoriteDelete(
        ...favoriteRequest("DELETE", recipe!.id),
      );
      expect((await del1.json()).isFavorite).toBe(false);
      const del2 = await favoriteDelete(
        ...favoriteRequest("DELETE", recipe!.id),
      );
      expect((await del2.json()).isFavorite).toBe(false);
    });

    it("antwortet einheitlich mit 404 für fremde/unbekannte Rezepte", async () => {
      const user = await registerTestUser("s9@example.de");
      sessionState.user = { id: user.id, email: "s9@example.de" };
      const otherUser = await registerTestUser("s10@example.de");
      const foreignRecipe = await createRecipe(
        otherUser.id,
        validRecipeInput({ title: "Fremd" }),
      );

      const putForeign = await favoritePut(
        ...favoriteRequest("PUT", foreignRecipe!.id),
      );
      expect(putForeign.status).toBe(404);
      const delMissing = await favoriteDelete(
        ...favoriteRequest("DELETE", "00000000-0000-0000-0000-000000000000"),
      );
      expect(delMissing.status).toBe(404);
      // Kein Seiteneffekt:
      const list = await listRecipes(otherUser.id);
      expect(list[0].isFavorite).toBe(false);
    });

    it("lehnt anonymen Zugriff mit 401 ab", async () => {
      const user = await registerTestUser("s11@example.de");
      const recipe = await createRecipe(
        user.id,
        validRecipeInput({ title: "Anonym" }),
      );
      sessionState.user = null;

      const put = await favoritePut(...favoriteRequest("PUT", recipe!.id));
      expect(put.status).toBe(401);
      const del = await favoriteDelete(
        ...favoriteRequest("DELETE", recipe!.id),
      );
      expect(del.status).toBe(401);
    });
  });

  it("GET /api/recipes wendet Query-Filter an", async () => {
    const user = await registerTestUser("s12@example.de");
    sessionState.user = { id: user.id, email: "s12@example.de" };
    const recipe = await createRecipe(
      user.id,
      validRecipeInput({ title: "Apfelkuchen", tags: ["Süß"] }),
    );
    await setRecipeFavorite(user.id, recipe!.id, true);

    const byQuery = await listGet(
      new Request("http://test/api/recipes?q=APFEL"),
    );
    expect(((await byQuery.json()) as { recipes: unknown[] }).recipes).toHaveLength(1);

    const byTag = await listGet(
      new Request("http://test/api/recipes?tag=süß"),
    );
    expect(((await byTag.json()) as { recipes: unknown[] }).recipes).toHaveLength(1);

    const byFavorite = await listGet(
      new Request("http://test/api/recipes?favorite=true"),
    );
    expect(((await byFavorite.json()) as { recipes: unknown[] }).recipes).toHaveLength(1);

    const none = await listGet(
      new Request("http://test/api/recipes?q=unsichtbar&favorite=true"),
    );
    expect(((await none.json()) as { recipes: unknown[] }).recipes).toHaveLength(0);
  });
});
