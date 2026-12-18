import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "cheerio";
import { describe, expect, it } from "vitest";
import { extractMicrodata } from "@/server/import/extractors/microdata";

/**
 * Unit-Tests des generischen Microdata-Fallbacks (M2) – lokale Fixtures.
 */

const fixtureDir = path.resolve(__dirname, "../fixtures/import");
const fixture = (name: string) =>
  readFileSync(path.join(fixtureDir, name), "utf8");

describe("extractMicrodata", () => {
  it("liest ein vollständiges Recipe-Microdata", () => {
    const recipe = extractMicrodata(load(fixture("microdata-basic.html")));
    expect(recipe).not.toBeNull();
    expect(recipe?.title).toBe("Tomatensuppe");
    expect(recipe?.description).toBe("Schnelle Suppe aus frischen Tomaten.");
    expect(recipe?.yield).toBe("für 4 Personen");
    expect(recipe?.ingredients).toEqual(["800 g Tomaten", "1 Zwiebel"]);
    expect(recipe?.steps).toEqual([
      "Zwiebel anschwitzen.",
      "Tomaten hinzufügen und köcheln.",
    ]);
  });

  it("liefert null ohne Recipe-Itemscope", () => {
    expect(extractMicrodata(load(fixture("no-recipe.html")))).toBeNull();
    expect(extractMicrodata(load("<html><body></body></html>"))).toBeNull();
  });

  it("zerlegt reine <ol>-Listen ohne itemprop in Schritte", () => {
    const recipe = extractMicrodata(load(`
      <div itemscope itemtype="http://schema.org/Recipe">
        <span itemprop="name">Schnelle Suppe</span>
        <span itemprop="recipeYield">2 Portionen</span>
        <span itemprop="recipeIngredient">1 Zwiebel</span>
        <ol itemprop="recipeInstructions">
          <li>Zwiebel schneiden.</li>
          <li>Wasser aufkochen.</li>
        </ol>
      </div>`));
    expect(recipe?.steps).toEqual([
      "Zwiebel schneiden.",
      "Wasser aufkochen.",
    ]);
  });

  it("verwendet nur den ersten Rezept-Itemscope (kein Mischen)", () => {
    const recipe = extractMicrodata(load(`
      <div itemscope itemtype="https://schema.org/Recipe">
        <span itemprop="name">Erstes Rezept</span>
        <span itemprop="recipeIngredient">1 Mehl</span>
      </div>
      <div itemscope itemtype="https://schema.org/Recipe">
        <span itemprop="name">Zweites Rezept</span>
        <span itemprop="recipeIngredient">2 Zucker</span>
      </div>`));
    expect(recipe?.title).toBe("Erstes Rezept");
    expect(recipe?.ingredients).toEqual(["1 Mehl"]);
  });

  it("dekodiert HTML-Entities und normalisiert Leerzeichen", () => {
    const recipe = extractMicrodata(load(`
      <div itemscope itemtype="https://schema.org/Recipe">
        <span itemprop="name">Grüne &amp; saftige&nbsp;Curry</span>
      </div>`));
    expect(recipe?.title).toBe("Grüne & saftige Curry");
  });
});
