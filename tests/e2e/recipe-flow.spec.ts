import { expect, test } from "@playwright/test";

/**
 * M1-Abnahmefluss (AP 6):
 * Registrieren → Anmelden → Rezept mit 2 Zutaten und 2 Schritten anlegen →
 * Detailansicht prüfen → Titel, eine Zutat und Reihenfolge ändern →
 * nach Reload prüfen → löschen → Abmelden.
 */
test("kompletter Rezept-CRUD-Ablauf", async ({ page }) => {
  const email = `e2e-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}@example.de`;
  const password = "geheim123";

  // ---- Registrieren ----
  await page.goto("/register");
  await expect(page.getByRole("heading", { name: "Konto erstellen" })).toBeVisible();
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await page.waitForURL("**/login");

  // ---- Anmelden ----
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.waitForURL("**/recipes");

  // Leerzustand mit Hinweis auf das erste Rezept:
  await expect(page.getByText("Erstes Rezept anlegen").first()).toBeVisible();

  // ---- Rezept anlegen (2 Zutaten, 2 Schritte) ----
  await page
    .getByRole("link", { name: /Erstes Rezept anlegen|Neues Rezept/ })
    .first()
    .click();
  await page.waitForURL("**/recipes/new");

  await page.getByLabel("Titel *").fill("E2E-Testrezept");
  await page
    .getByLabel("Beschreibung")
    .fill("Automatischer End-to-End-Test");
  await page.getByLabel("Standardportionen *").fill("4");

  // Zutat 1
  await page.getByLabel("Menge").first().fill("250");
  await page.getByLabel("Einheit").first().fill("g");
  await page.getByLabel("Zutatenname *").first().fill("Mehl");

  // Zutat 2 anlegen
  await page.getByRole("button", { name: "Zutat hinzufügen" }).click();
  await page.getByLabel("Menge").nth(1).fill("4");
  await page.getByLabel("Zutatenname *").nth(1).fill("Eier");

  // Schritt 1
  await page.getByLabel("Text für Schritt 1").fill("Mehl und Eier verrühren.");
  // Schritt 2 anlegen
  await page.getByRole("button", { name: "Schritt hinzufügen" }).click();
  await page.getByLabel("Text für Schritt 2").fill("Teig 10 Minuten ruhen lassen.");

  await page.getByRole("button", { name: "Rezept anlegen" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);

  // ---- Detailansicht prüfen ----
  await expect(
    page.getByRole("heading", { name: "E2E-Testrezept" }),
  ).toBeVisible();
  await expect(page.getByText("Automatischer End-to-End-Test")).toBeVisible();
  await expect(page.getByText("4 Portionen")).toBeVisible();
  await expect(page.getByText("250 g", { exact: true })).toBeVisible();
  await expect(page.getByText("Mehl", { exact: true })).toBeVisible();
  await expect(page.getByText("Eier", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Mehl und Eier verrühren."),
  ).toBeVisible();
  await expect(
    page.getByText("Teig 10 Minuten ruhen lassen."),
  ).toBeVisible();

  // Reihenfolge der Zutaten in der Detailansicht:
  const ingredientItems = page.locator(
    'section:has(h2:text-is("Zutaten")) li',
  );
  await expect(ingredientItems).toHaveCount(2);
  await expect(ingredientItems.nth(0)).toContainText("Mehl");
  await expect(ingredientItems.nth(1)).toContainText("Eier");

  // ---- Titel, Zutat und Reihenfolge ändern ----
  await page.getByRole("link", { name: "Bearbeiten" }).click();
  await page.waitForURL(/\/edit$/);

  await page.getByLabel("Titel *").fill("E2E-Testrezept geändert");

  // Zutat 1 (Mehl) nach unten schieben → Eier steht jetzt zuerst:
  await page
    .getByRole("button", { name: "Zutat 1 nach unten verschieben" })
    .click();

  await page.getByRole("button", { name: "Änderungen speichern" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);

  await expect(
    page.getByRole("heading", { name: "E2E-Testrezept geändert" }),
  ).toBeVisible();
  const editedItems = page.locator(
    'section:has(h2:text-is("Zutaten")) li',
  );
  await expect(editedItems.nth(0)).toContainText("Eier");
  await expect(editedItems.nth(1)).toContainText("Mehl");

  // ---- Änderungen nach erneutem Laden prüfen ----
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "E2E-Testrezept geändert" }),
  ).toBeVisible();
  const reloadedItems = page.locator(
    'section:has(h2:text-is("Zutaten")) li',
  );
  await expect(reloadedItems.nth(0)).toContainText("Eier");
  await expect(reloadedItems.nth(1)).toContainText("Mehl");

  // ---- Rezept löschen (mit Bestätigung) ----
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Löschen" }).click();
  await page.waitForURL("**/recipes");
  await expect(page.getByText("Erstes Rezept anlegen").first()).toBeVisible();

  // ---- Abmelden ----
  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.waitForURL("**/login");

  // Nach dem Abmelden sind geschützte Seiten nicht mehr erreichbar:
  await page.goto("/recipes");
  await page.waitForURL("**/login");
});
