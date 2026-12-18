import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "cheerio";
import { describe, expect, it } from "vitest";
import { extractJsonLd } from "@/server/import/extractors/json-ld";

/**
 * Unit-Tests des JSON-LD-Extraktors (M2) – ausschließlich lokale Fixtures,
 * kein Netzwerkzugriff.
 */

const fixtureDir = path.resolve(__dirname, "../fixtures/import");
const fixture = (name: string) =>
  readFileSync(path.join(fixtureDir, name), "utf8");

function extract(html: string) {
  return extractJsonLd(load(html));
}

describe("extractJsonLd", () => {
  it("liest ein einzelnes Recipe-Objekt", () => {
    const recipe = extract(fixture("json-ld-single.html"));
    expect(recipe).not.toBeNull();
    expect(recipe?.title).toBe("Apfelkuchen");
    expect(recipe?.yield).toBe("4 Portionen");
    expect(recipe?.ingredients).toEqual([
      "200 g Mehl",
      "1,5 EL Olivenöl",
      "2 Äpfel",
    ]);
    expect(recipe?.steps).toHaveLength(2);
    expect(recipe?.steps[0]).toBe("Mehl mit Öl verrühren.");
  });

  it("verarbeitet Arrays und @graph mit vollqualifiziertem @type", () => {
    const recipe = extract(fixture("json-ld-graph.html"));
    expect(recipe?.title).toBe("Nudelsalat");
    expect(recipe?.yield).toBe("12 Stück");
    expect(recipe?.ingredients).toHaveLength(2);
    // Einzelner Anweisungstext bleibt EIN Schritt (kein Satzpunkt-Split).
    expect(recipe?.steps).toEqual([
      "Nudeln kochen, Gurke schneiden, mischen.",
    ]);
  });

  it("bricht bei ungültigem JSON-LD nicht ab, wenn ein gültiges folgt", () => {
    const recipe = extract(fixture("json-ld-invalid-script.html"));
    expect(recipe?.title).toBe("Rote Grütze");
    expect(recipe?.ingredients).toEqual(["400 g Rote Grütze"]);
  });

  it("wählt den vollständigsten Kandidaten (kein Mischen von Feldern)", () => {
    const recipe = extract(fixture("json-ld-multiple.html"));
    expect(recipe?.title).toBe("Vollständiges Rezept");
    expect(recipe?.ingredients).toEqual(["100 g Zucker", "3 Eier"]);
    expect(recipe?.steps).toHaveLength(2);
  });

  it("flacht HowToSection, ListItem und Fließtexte korrekt ab", () => {
    const recipe = extract(fixture("json-ld-sections.html"));
    expect(recipe?.steps).toEqual([
      "Zwiebel würfeln.",
      "Kartoffeln schälen.",
      "Alles 20 Minuten köcheln.",
      "Zum Schluss abschmecken und servieren.",
    ]);
    // Containernamen werden nicht als Schritt übernommen.
    expect(recipe?.steps).not.toContain("Vorbereitung");
  });

  it("liefert null auf einer Seite ohne Rezept", () => {
    expect(extract(fixture("no-recipe.html"))).toBeNull();
  });

  it("liefert null bei leerem HTML", () => {
    expect(extract("<html><body></body></html>")).toBeNull();
  });

  it("akzeptiert recipeIngredient als einzelnen String mit Zeilenumbrüchen", () => {
    const recipe = extract(`
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": "Einfach",
        "recipeIngredient": "Mehl\\nZucker\\nEier",
        "recipeInstructions": "Rühren."
      }
      </script>`);
    expect(recipe?.ingredients).toEqual(["Mehl", "Zucker", "Eier"]);
    expect(recipe?.steps).toEqual(["Rühren."]);
  });

  it("verarbeitet recipeYield als Array (erster Eintrag gewinnt)", () => {
    const recipe = extract(`
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": "Teig",
        "recipeYield": ["4 Portionen", "8 Stück"]
      }
      </script>`);
    expect(recipe?.yield).toBe("4 Portionen");
  });

  it("ignoriert Rezepte ohne jede brauchbare Angabe", () => {
    const recipe = extract(`
      <script type="application/ld+json">
      { "@context": "https://schema.org", "@type": "Recipe", "name": "   " }
      </script>`);
    expect(recipe).toBeNull();
  });

  it("findet Rezepte, die in verschachtelten Hauptcontainern hängen", () => {
    const recipe = extract(`
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "mainEntity": {
          "@type": "Recipe",
          "name": "Verschachtelt",
          "recipeIngredient": ["1 EL Zucker"]
        }
      }
      </script>`);
    expect(recipe?.title).toBe("Verschachtelt");
  });
});
