import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * M2-Abnahmefluss (URL-Import):
 * Registrieren → /recipes/import → kontrollierter Abruf einer lokalen
 * Testseite (Fixtures, kein Drittanbieter) → Vorschau mit Warnungen →
 * korrigieren → explizit speichern → Detailansicht.
 *
 * Zusätzlich: Anonym wird umgeleitet, ein Rezept-frei-Fehler wird
 * verständlich angezeigt und speichert nichts.
 */

const FIXTURE_DIR = path.resolve(__dirname, "../fixtures/import");
const FIXTURE_PORT = 4323;
const fixture = (name: string) =>
  readFileSync(path.join(FIXTURE_DIR, name), "utf8");

let fixtureServer: Server | null = null;

test.beforeAll(async () => {
  fixtureServer = createServer((req, res) => {
    const url = req.url ?? "/";
    if (url.startsWith("/rezept")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fixture("full-recipe.html"));
      return;
    }
    if (url.startsWith("/kein-rezept")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fixture("no-recipe.html"));
      return;
    }
    res.writeHead(404, { "Content-Type": "text/html" });
    res.end("<html><body>nicht gefunden</body></html>");
  });
  await new Promise<void>((resolve) => {
    fixtureServer!.listen(FIXTURE_PORT, "127.0.0.1", () => resolve());
  });
});

test.afterAll(async () => {
  if (fixtureServer) {
    fixtureServer.closeAllConnections?.();
    await new Promise<void>((resolve) =>
      fixtureServer!.close(() => resolve()),
    );
  }
});

async function registerFreshUser(page: import("@playwright/test").Page) {
  const email = `e2e-import-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}@example.de`;
  const password = "geheim123";

  await page.goto("/register");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await page.waitForURL("**/login");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.waitForURL("**/recipes");
  return email;
}

test("Anonyme Nutzer werden zur Anmeldung umgeleitet", async ({ page }) => {
  await page.goto("/recipes/import");
  await page.waitForURL("**/login");
  await expect(page.getByRole("heading", { name: "Anmelden" })).toBeVisible();
});

test("kompletter Importablauf: URL → Vorschau → korrigieren → speichern", async ({
  page,
}) => {
  await registerFreshUser(page);

  // Importseite
  await page.goto("/recipes/import");
  await expect(page.getByRole("heading", { name: "Rezept importieren" })).toBeVisible();
  await expect(page.getByLabel("Rezept-URL")).toBeVisible();

  // URL eingeben und Vorschau laden
  await page
    .getByLabel("Rezept-URL")
    .fill(`http://127.0.0.1:${FIXTURE_PORT}/rezept`);
  await page.getByRole("button", { name: "Rezept laden" }).click();

  // Vorschau sichtbar – noch nicht gespeichert
  await expect(
    page.getByText("Vorschau – noch nicht gespeichert"),
  ).toBeVisible();
  await expect(page.getByLabel("Titel *")).toHaveValue("Import-Testrezept");

  // Warnungen sind sichtbar (Bereich + mindestens ein Hinweis)
  const warningRegion = page.getByRole("region", {
    name: "Hinweise zur Vorschau",
  });
  await expect(warningRegion).toBeVisible();
  await expect(warningRegion.locator("li").first()).toBeVisible();

  // Originaltext unstrukturierter Zeilen bleibt sichtbar
  await expect(page.getByText("Originaltext:").first()).toBeVisible();
  await expect(page.getByText("1–2 Tomaten").first()).toBeVisible();

  // Reihenfolge der Schritte (nicht umsortiert)
  const stepOne = page.getByLabel("Text für Schritt 1");
  await expect(stepOne).toHaveValue("Mehl, Öl und Salz verrühren.");

  // Korrektur vor dem Speichern
  await page.getByLabel("Titel *").fill("Importierter E2E-Kuchen");

  // Explizites Speichern über die bestehende Rezept-API
  await page.getByRole("button", { name: "Rezept speichern" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);

  // Detailansicht mit gespeichertem Titel, ohne „noch nicht gespeichert“
  await expect(
    page.getByRole("heading", { name: "Importierter E2E-Kuchen" }),
  ).toBeVisible();
  await expect(page.getByText("noch nicht gespeichert")).toHaveCount(0);
  await expect(page.getByText("Import-Testrezept")).toHaveCount(0);

  // Haushaltszugehörigkeit: Rezept erscheint in der eigenen Übersicht
  await page.goto("/recipes");
  await expect(
    page.getByRole("link", { name: /Importierter E2E-Kuchen/ }),
  ).toBeVisible();
});

test("Fehlerhafte Importseite wird verständlich angezeigt und speichert nichts", async ({
  page,
}) => {
  await registerFreshUser(page);

  await page.goto("/recipes/import");
  await page
    .getByLabel("Rezept-URL")
    .fill(`http://127.0.0.1:${FIXTURE_PORT}/kein-rezept`);
  await page.getByRole("button", { name: "Rezept laden" }).click();

  // Kontrollierte Fehlermeldung, keine Vorschau (präziser Locator, weil
  // Nexts Route-Announcer ebenfalls role="alert" trägt)
  await expect(
    page.getByText("Auf der Seite wurde kein Rezept gefunden.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText("Vorschau – noch nicht gespeichert")).toHaveCount(
    0,
  );
  await expect(page.getByLabel("Rezept-URL")).toBeVisible();

  // Keine Rezepte angelegt (Leerzustand der Übersicht)
  await page.goto("/recipes");
  await expect(page.getByText("Erstes Rezept anlegen").first()).toBeVisible();
});
