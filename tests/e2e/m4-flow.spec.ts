import { expect, test } from "@playwright/test";

/**
 * M4-Abnahmefluss:
 * 1. Rezept anlegen → im Wochenplan einplanen → aus dem Wochenplan die
 *    Einkaufsliste erzeugen → Posten in Kategorien mit Menge sehen,
 *    abhaken (Fortschritt), Textexport und Share-Link nutzen.
 * 2. Die geteilte Nur-Lese-Ansicht öffnet ohne Session, zeigt die Liste,
 *    bietet aber keine Bearbeitung.
 *
 * Registrierung/Rezept-Editor wie in m3-flow.spec.ts.
 */

async function registerFreshUser(page: import("@playwright/test").Page) {
  const email = `e2e-m4-${Date.now()}-${Math.random()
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

/** Minimalrezept über den bestehenden Editor anlegen (250 g Mehl). */
async function createSimpleRecipe(
  page: import("@playwright/test").Page,
  title: string,
) {
  await page.goto("/recipes/new");
  await page.getByLabel("Titel *").fill(title);
  await page.getByLabel("Standardportionen *").fill("4");
  await page.getByLabel("Menge").first().fill("250");
  await page.getByLabel("Einheit").first().fill("g");
  await page.getByLabel("Zutatenname *").first().fill("Mehl");
  await page
    .getByLabel("Text für Schritt 1")
    .fill("Alles verrühren und backen.");
  await page.getByRole("button", { name: "Rezept anlegen" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);
}

test("Wochenplan → Einkaufsliste erzeugen, abhaken, teilen (Nur-Lese)", async ({
  page,
  browser,
}) => {
  await registerFreshUser(page);
  await createSimpleRecipe(page, "Kuchenteig");

  // ---- Zugang über die Rezeptübersicht ----
  await page.goto("/recipes");
  await page.getByRole("link", { name: "Wochenplan" }).click();
  await page.waitForURL("**/meal-plan");

  // ---- Rezept in den Wochenplan einplanen ----
  await page.getByRole("button", { name: "+ Essen einplanen" }).first().click();
  // Formular ist offen (Überschrift), dann Rezept per LABEL wählen –
  // der option-Wert ist die Rezept-ID, nicht der Titel:
  await expect(page.getByText("Essen einplanen", { exact: true })).toBeVisible();
  // Das Label umschließt das select (enthält auch die Option-Texte) –
  // deshalb per Regex am Anfang statt exact:
  await page
    .getByLabel(/^Rezept/)
    .selectOption({ label: "Kuchenteig" });
  await page.getByLabel("Menge (Portionen)").fill("4");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Kuchenteig").first()).toBeVisible();

  // ---- Aus dem Wochenplan die Einkaufsliste öffnen ----
  await page.getByRole("link", { name: "Einkaufsliste" }).click();
  await page.waitForURL("**/shopping-lists");

  // Zeitraum ist auf die aktuelle Woche vorbelegt:
  await page.getByRole("button", { name: "Einkaufsliste erzeugen" }).click();

  // Posten: 250 g Mehl in der Vorratskategorie (Rezept+Plan herangezogen):
  await expect(
    page.getByRole("heading", { name: "Vorrat & Trockenwaren" }),
  ).toBeVisible();
  await expect(page.getByText(/250\s*g\s*Mehl/)).toBeVisible();
  await expect(page.getByText("0 von 1 erledigt")).toBeVisible();

  // ---- Abhaken → Fortschritt ----
  // Kontrollierte React-Checkbox: .check() verlangt den sofortigen
  // DOM-Zustand, der erst nach dem PATCH zurückkommt – deshalb .click()
  // und der Zustandsbeweis über den Fortschrittstext:
  await page.getByLabel("Mehl abhaken").click();
  await expect(page.getByText("1 von 1 erledigt")).toBeVisible();

  // ---- Textexport erreichbar ----
  await expect(page.getByRole("button", { name: "Als Text kopieren" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Herunterladen (.txt)" }),
  ).toBeVisible();

  // ---- Share-Link aktivieren ----
  await page.getByRole("button", { name: "Share-Link aktivieren" }).click();
  const shareInput = page.getByLabel("Share-Link");
  await expect(shareInput).toBeVisible();
  const shareUrl = await shareInput.inputValue();
  expect(shareUrl).toContain("/shopping-lists/shared/");
  await expect(
    page.getByRole("button", { name: "Share-Link deaktivieren" }),
  ).toBeVisible();

  // ---- Nur-Lese-Ansicht OHNE Session (eigener Browserkontext) ----
  const anonymous = await browser.newContext();
  const sharedPage = await anonymous.newPage();
  await sharedPage.goto(shareUrl);
  await expect(sharedPage.getByText("Geteilte Einkaufsliste")).toBeVisible();
  await expect(sharedPage.getByText(/250\s*g\s*Mehl/)).toBeVisible();
  await expect(
    sharedPage.getByRole("heading", { name: "Vorrat & Trockenwaren" }),
  ).toBeVisible();

  // Keine Bearbeitung in der geteilten Ansicht:
  await expect(
    sharedPage.getByRole("button", { name: "Neu berechnen" }),
  ).toHaveCount(0);
  await expect(
    sharedPage.getByRole("button", { name: "Share-Link aktivieren" }),
  ).toHaveCount(0);
  await expect(
    sharedPage.getByRole("button", { name: "Hinzufügen", exact: true }),
  ).toHaveCount(0);
  await expect(sharedPage.getByLabel("Mehl abhaken")).toBeDisabled();
  // Entfernen ist im Nur-Lese deaktiviert (gleiche Anzahl Posten):
  await expect(
    sharedPage.getByRole("button", { name: "Entfernen" }),
  ).toBeDisabled();

  // Textexport bleibt auch öffentlich nutzbar:
  await expect(
    sharedPage.getByRole("button", { name: "Als Text kopieren" }),
  ).toBeVisible();

  await anonymous.close();
});
