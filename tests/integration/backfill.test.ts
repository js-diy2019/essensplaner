import { execFileSync } from "node:child_process";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

/**
 * M3 AP1: idempotenter Backfill der kanonischen Quell-URL auf einer
 * Datenbank mit Bestandsdaten (in CI über den quality-Job mit abgedeckt).
 *
 * Der Backfill läuft als echter Kindprozess gegen die Testdatenbank –
 * derselbe Befehl wie im Deployment (scripts/backfill-source-url.ts).
 * Bestehende Rezeptmengen, Zutaten und Schritte dürfen sich nicht ändern.
 */

import { getDb } from "@/server/db";
import { recipes, recipeIngredientLines, recipeSteps } from "@/server/db/schema";
import { registerUser } from "@/server/auth/register";
import { createRecipe } from "@/server/recipes/service";
import { canonicalizeSourceUrl } from "@/lib/recipes/canonical-url";
import { closeDb, truncateAll } from "../helpers/db";

const repoRoot = path.resolve(__dirname, "../..");

function runBackfill(): { stdout: string; changed: number } {
  const stdout = execFileSync(
    process.execPath,
    ["scripts/backfill-source-url.ts"],
    {
      cwd: repoRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        // loadEnvFile überschreibt gesetzte Variablen nicht – trotzdem
        // explizit, damit nie die Dev-Database angerührt wird.
        DATABASE_URL: process.env.TEST_DATABASE_URL,
      },
    },
  );
  const match = /(\d+) gesetzt/.exec(stdout);
  return { stdout, changed: match ? Number(match[1]) : -1 };
}

async function countLines(recipeId: string): Promise<number> {
  const rows = await getDb()
    .select()
    .from(recipeIngredientLines)
    .where(eq(recipeIngredientLines.recipeId, recipeId));
  return rows.length;
}

async function countSteps(recipeId: string): Promise<number> {
  const rows = await getDb()
    .select()
    .from(recipeSteps)
    .where(eq(recipeSteps.recipeId, recipeId));
  return rows.length;
}

describe("Backfill source_url_canonical (Bestandsdaten)", () => {
  let userId: string;
  let recipeMissing: string;
  let recipeWrong: string;
  let recipeCorrect: string;
  let recipeNoUrl: string;

  beforeAll(async () => {
    await truncateAll();
    const result = await registerUser({
      email: "backfill@example.de",
      password: "geheim123",
    });
    if (!result.ok) throw new Error("registration failed");
    userId = result.userId;

    // RecipeInput = Zod-Ausgabetyp: optionale Textfelder als string|null,
    // defaultServings als normalisierter String.
    const base = {
      description: null as string | null,
      defaultServings: "4.00",
      servingsLabel: "Portionen",
      sourceName: null as string | null,
      ingredientLines: [
        {
          rawText: null as string | null,
          quantity: "200",
          unit: "g",
          ingredientName: "Mehl",
          preparation: null as string | null,
          isOptional: false,
        },
      ],
      steps: [{ text: "Rühren." }],
    };

    // 1) Bestandsrezept: Quell-URL vorhanden, canonical fehlt.
    recipeMissing = (
      await createRecipe(userId, {
        ...base,
        title: "Backfill fehlend",
        sourceUrl: "https://Bestand.de/rezept/?utm_source=nl&id=5",
      })
    )!.id;

    // 2) Bestandsrezept: canonical gesetzt, aber falsch/veraltet.
    recipeWrong = (
      await createRecipe(userId, {
        ...base,
        title: "Backfill veraltet",
        sourceUrl: "https://example.com/alt",
        sourceName: "Beispiel",
      })
    )!.id;
    await getDb()
      .update(recipes)
      .set({ sourceUrlCanonical: "https://example.com/veraltet" })
      .where(eq(recipes.id, recipeWrong));

    // 3) Bestandsrezept: canonical bereits korrekt.
    recipeCorrect = (
      await createRecipe(userId, {
        ...base,
        title: "Backfill korrekt",
        sourceUrl: "https://example.com/neu",
      })
    )!.id;
    await getDb()
      .update(recipes)
      .set({ sourceUrlCanonical: canonicalizeSourceUrl("https://example.com/neu") })
      .where(eq(recipes.id, recipeCorrect));

    // 4) Manuelles Rezept ohne Quell-URL bleibt unberührt.
    recipeNoUrl = (
      await createRecipe(userId, {
        ...base,
        title: "Ohne Quelle",
        sourceUrl: null as string | null,
      })
    )!.id;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("setzt fehlende und veraltete Werte, bleibt idempotent und erhält Bestandsdaten", async () => {
    // Bestandsdaten vor dem Backfill festhalten:
    const before = await getDb().select().from(recipes);
    expect(before).toHaveLength(4);

    const first = runBackfill();
    expect(first.changed).toBe(2); // fehlend + veraltet
    expect(first.stdout).toContain("1 unverändert");

    const rows = await getDb().select().from(recipes);
    const byId = new Map(rows.map((r) => [r.id, r]));

    expect(byId.get(recipeMissing)?.sourceUrlCanonical).toBe(
      "https://bestand.de/rezept?id=5",
    );
    expect(byId.get(recipeWrong)?.sourceUrlCanonical).toBe(
      "https://example.com/alt",
    );
    expect(byId.get(recipeCorrect)?.sourceUrlCanonical).toBe(
      "https://example.com/neu",
    );
    expect(byId.get(recipeNoUrl)?.sourceUrlCanonical).toBeNull();
    // Original-URL bleibt unverändert:
    expect(byId.get(recipeMissing)?.sourceUrl).toBe(
      "https://Bestand.de/rezept/?utm_source=nl&id=5",
    );

    // Zweiter Lauf: keine Änderungen mehr (idempotent).
    const second = runBackfill();
    expect(second.changed).toBe(0);

    // Bestandsdaten sind erhalten (Mengen, Zutaten, Schritte, Titel).
    const after = await getDb().select().from(recipes);
    expect(after).toHaveLength(4);
    const originalById = new Map(before.map((r) => [r.id, r]));
    for (const row of after) {
      const original = originalById.get(row.id)!;
      expect(row.title).toBe(original.title);
      expect(row.defaultServings).toBe(original.defaultServings);
      expect(row.servingsLabel).toBe(original.servingsLabel);
      expect(row.sourceUrl).toBe(original.sourceUrl);
      expect(row.updatedAt).toEqual(original.updatedAt);
    }
    expect(await countLines(recipeMissing)).toBe(1);
    expect(await countSteps(recipeMissing)).toBe(1);
  });
});
