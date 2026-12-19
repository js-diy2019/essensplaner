import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, truncateAll } from "../helpers/db";
import { recipeInputSchema } from "@/lib/validation/recipe";
import {
  createRecipe,
  getRecipe,
  listRecipes,
  listTagsForUser,
  updateRecipe,
} from "@/server/recipes/service";
import { registerUser } from "@/server/auth/register";
import { getDb } from "@/server/db";
import { recipeTags, tags } from "@/server/db/schema";

/** Jeder Testbenutzer erhält über die Registrierung einen eigenen Haushalt. */
async function registerTestUser(email: string): Promise<{ id: string }> {
  const result = await registerUser({ email, password: "geheim123" });
  if (!result.ok) throw new Error("registration failed");
  return { id: result.userId };
}

const VALID_RECIPE = {
  title: "Tag-Test",
  defaultServings: "4.00",
  servingsLabel: "Portionen",
  ingredientLines: [
    {
      // Zod-Eingabe (wie vom Editor gesendet): "" statt null.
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

describe("Tags (M3, Service-Ebene)", () => {
  beforeEach(async () => {
    await truncateAll();
  });

  afterAll(async () => {
    await closeDb();
  });

  it("normalisiert die Anzeigeform beim Vergleich (Vegan/vegan/Trimmen)", async () => {
    const user = await registerTestUser("tags-1@example.de");

    const a = await createRecipe(
      user.id,
      validRecipeInput({ title: "A", tags: ["Vegan"] }),
    );
    const b = await createRecipe(
      user.id,
      validRecipeInput({ title: "B", tags: ["  vegan  "] }),
    );
    expect(a?.tags).toEqual(["Vegan"]);
    // Rezept B verweist auf DENSelben Haushalts-Tag: die Anzeigeform des
    // Haushalts („Vegan") bleibt erhalten, nicht die Eingabeform von B.
    expect(b?.tags).toEqual(["Vegan"]);

    // Ein Tag pro Haushalt trotz verschiedener Schreibweisen:
    const db = getDb();
    const allTags = await db.select().from(tags);
    expect(allTags).toHaveLength(1);
    expect(allTags[0]).toMatchObject({
      name: "Vegan",
      normalizedName: "vegan",
    });

    // Doppelte Schreibweisen INNERHALB eines Rezepts werden dedupliziert:
    const c = await createRecipe(
      user.id,
      validRecipeInput({ title: "C", tags: ["Quick", "quick", "QUICK "] }),
    );
    expect(c?.tags).toEqual(["Quick"]);
  });

  it("hält Haushalte getrennt: gleicher Tagname, eigene Tags je Haushalt", async () => {
    const user1 = await registerTestUser("tags-h1@example.de");
    await createRecipe(
      user1.id,
      validRecipeInput({ title: "R1", tags: ["Vegan"] }),
    );

    const user2 = await registerTestUser("tags-h2@example.de");
    await createRecipe(
      user2.id,
      validRecipeInput({ title: "R2", tags: ["Vegan"] }),
    );

    const db = getDb();
    const allTags = await db.select().from(tags);
    expect(allTags).toHaveLength(2);

    const list1 = await listRecipes(user1.id);
    const list2 = await listRecipes(user2.id);
    expect(list1).toHaveLength(1);
    expect(list2).toHaveLength(1);
    expect(list1[0].tags).toEqual(["Vegan"]);
    expect(list2[0].tags).toEqual(["Vegan"]);
    // Vorschläge enthalten nur die eigenen Tags:
    expect(await listTagsForUser(user1.id)).toEqual(["Vegan"]);
    expect(await listTagsForUser(user2.id)).toEqual(["Vegan"]);
    // Zwei getrennte Tag-Zeilen mit gleichem Namen, aber eigenem Haushalt:
    const all = await db.select().from(tags);
    expect(all).toHaveLength(2);
    expect(all[0].id).not.toBe(all[1].id);
    expect(all[0].householdId).not.toBe(all[1].householdId);
  });

  it("aktualisiert die Zuordnungen beim Bearbeiten, alte Tags bleiben bestehen", async () => {
    const user = await registerTestUser("tags-3@example.de");

    const recipe = await createRecipe(
      user.id,
      validRecipeInput({ tags: ["Süß", "Käse"] }),
    );
    expect(recipe).not.toBeNull();

    const updated = await updateRecipe(
      user.id,
      recipe!.id,
      validRecipeInput({ tags: ["Herzhaft"] }),
    );
    expect(updated?.tags).toEqual(["Herzhaft"]);

    // Verwaiste Zuordnung ist weg, Tags selbst bleiben erhalten:
    const db = getDb();
    const links = await db
      .select()
      .from(recipeTags)
      .where(eq(recipeTags.recipeId, recipe!.id));
    expect(links).toHaveLength(1);
    const allTags = await db.select().from(tags).orderBy(tags.normalizedName);
    expect(allTags.map((t) => t.name)).toEqual(["Herzhaft", "Käse", "Süß"]);
  });

  it("bricht die Rezepttransaktion komplett zurück, wenn ein späterer Schritt fehlschlägt", async () => {
    const user = await registerTestUser("tags-4@example.de");
    const db = getDb();
    // M1-Mechanik: ein Fehler in einem späteren Schritt derselben Transaktion
    // (hier recipe_steps) rollt Rezept UND Tag-Anlage komplett zurück.
    await db.execute(`
      CREATE OR REPLACE FUNCTION test_fail_step() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'forced failure'; END;
      $$ LANGUAGE plpgsql;
    `);
    await db.execute(
      "CREATE TRIGGER test_fail_tags_trigger BEFORE INSERT ON recipe_steps FOR EACH ROW EXECUTE FUNCTION test_fail_step()",
    );
    try {
      await expect(
        createRecipe(user.id, validRecipeInput({ tags: ["Weg"] })),
      ).rejects.toThrow();

      // Weder Rezept noch Tags sind angelegt:
      expect(await db.select().from(tags)).toHaveLength(0);
      expect(await db.select().from(recipeTags)).toHaveLength(0);
    } finally {
      // Immer aufräumen – auch bei fehlgeschlagener Assertion, sonst stirbt
      // jeder spätere Testlauf an dem Trigger.
      await db.execute(
        "DROP TRIGGER IF EXISTS test_fail_tags_trigger ON recipe_steps",
      );
      await db.execute("DROP FUNCTION IF EXISTS test_fail_step()");
    }
  });

  it("liefert tags in Listen- und Detailantworten", async () => {
    const user = await registerTestUser("tags-5@example.de");
    const recipe = await createRecipe(
      user.id,
      validRecipeInput({ tags: ["Beta", "Alpha"] }),
    );

    const list = await listRecipes(user.id);
    // Sortierung der Tag-Namen alphabetisch (unabhängig von Eingabereihenfolge):
    expect(list[0].tags).toEqual(["Alpha", "Beta"]);

    const detail = await getRecipe(user.id, recipe!.id);
    expect(detail?.tags).toEqual(["Alpha", "Beta"]);
  });

  it("validiert Tag-Limits und Steuerzeichen über das Rezeptschema", () => {
    expect(
      recipeInputSchema.safeParse({ ...VALID_RECIPE, tags: ["ok"] })
        .success,
    ).toBe(true);

    //21 Tags → Fehler:
    const many = Array.from({ length: 21 }, (_, i) => `t${i}`);
    expect(
      recipeInputSchema.safeParse({
        ...VALID_RECIPE,
        tags: many,
      }).success,
    ).toBe(false);

    // Leeres Tag nach Trimmen:
    expect(
      recipeInputSchema.safeParse({
        ...VALID_RECIPE,
        tags: ["   "],
      }).success,
    ).toBe(false);

    // Steuerzeichen:
    expect(
      recipeInputSchema.safeParse({
        ...VALID_RECIPE,
        tags: ["ei\ner"],
      }).success,
    ).toBe(false);

    //41 Zeichen:
    expect(
      recipeInputSchema.safeParse({
        ...VALID_RECIPE,
        tags: ["x".repeat(41)],
      }).success,
    ).toBe(false);
    expect(
      recipeInputSchema.safeParse({
        ...VALID_RECIPE,
        tags: ["x".repeat(40)],
      }).success,
    ).toBe(true);

    // Ohne tags weiterhin gültig (während der Auslieferung kompatibel):
    expect(
      recipeInputSchema.safeParse(VALID_RECIPE).success,
    ).toBe(true);
  });
});
