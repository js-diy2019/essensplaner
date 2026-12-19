import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * M3-Abnahmefluss:
 * 1. Tag zum Rezept hinzufügen → in Übersicht/Detail sehen → über Suche,
 *    Tag-Filter und Favoritenfilter wiederfinden.
 * 2. Portionen verändern, skalierte Mengen prüfen, auf Standard zurück-
 *    setzen, neu laden → Standardwert wiederherstellen.
 * 3. Re-Import derselben URL → Duplikathinweis in der Vorschau →
 *    „Vorhandenes Rezept öffnen“ → erneuter Versuch → „Trotzdem als
 *    Kopie speichern“.
 *
 * Fixtures über einen lokalen HTTP-Server (kein Drittanbieter), wie in
 * import-flow.spec.ts.
 */

const FIXTURE_DIR = path.resolve(__dirname, "../fixtures/import");
const FIXTURE_PORT = 4324;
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
  const email = `e2e-m3-${Date.now()}-${Math.random()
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

/** Minimalrezept über den bestehenden Editor anlegen. */
async function createSimpleRecipe(
  page: import("@playwright/test").Page,
  title: string,
  options: { tag?: string } = {},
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

  if (options.tag) {
    await page.getByLabel("Tags (optional)").fill(options.tag);
    await page
      .getByRole("button", { name: "Hinzufügen", exact: true })
      .click();
    await expect(
      page.getByRole("listitem").filter({ hasText: options.tag }).first(),
    ).toBeVisible();
  }

  await page.getByRole("button", { name: "Rezept anlegen" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);
}

test("Tag zu Rezept hinzufügen, danach über Suche und Favoritenfilter finden", async ({
  page,
}) => {
  await registerFreshUser(page);

  // ---- Rezept mit Tag anlegen ----
  await createSimpleRecipe(page, "Bunter Salat", { tag: "herbst" });

  // Detailansicht zeigt den Chip:
  await expect(page.getByRole("heading", { name: "Bunter Salat" })).toBeVisible();
  await expect(page.getByText("herbst", { exact: true }).first()).toBeVisible();

  // Zweites Rezept ohne Tag (für die Filterung):
  await createSimpleRecipe(page, "Kürbissuppe");

  // ---- Übersicht: Chips sichtbar ----
  await page.goto("/recipes");
  await expect(page.getByRole("link", { name: /Bunter Salat/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Kürbissuppe/ })).toBeVisible();

  // ---- Suche (Debounce) ----
  await page.getByLabel("Suche").fill("salat");
  await expect(page.getByRole("link", { name: /Bunter Salat/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Kürbissuppe/ })).toHaveCount(0);

  // Keine Treffer → verständlicher Leerzustand:
  await page.getByLabel("Suche").fill("gibtsicherlichnicht");
  await expect(page.getByText("Keine Treffer")).toBeVisible();
  await expect(
    page.getByText("Keine Rezepte entsprechen deinen Filtern."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Filter zurücksetzen" }).click();
  await expect(page.getByRole("link", { name: /Kürbissuppe/ })).toBeVisible();

  // ---- Tag-Filter ----
  await page.getByLabel("Tag", { exact: true }).selectOption("herbst");
  await expect(page.getByRole("link", { name: /Bunter Salat/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Kürbissuppe/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Filter zurücksetzen" }).click();

  // ---- Favorit markieren und filtern ----
  await page
    .getByRole("link", { name: /Bunter Salat/ })
    .locator("xpath=..")
    .getByRole("button", { name: "Als Favorit markieren" })
    .click();
  await expect(
    page
      .getByRole("link", { name: /Bunter Salat/ })
      .locator("xpath=..")
      .getByRole("button", { name: "Favorit entfernen" }),
  ).toBeVisible();

  // Checkbox umschalten und die dadurch entstehende URL abwarten
  // (kontrollierte React-Checkbox + Server-Navigation):
  await page.getByLabel("Nur Favoriten").click();
  await page.waitForURL(/favorite=true/);
  await expect(page.getByRole("link", { name: /Bunter Salat/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Kürbissuppe/ })).toHaveCount(0);

  // Zweites Rezept ohne Favorit erscheint im Favoritenfilter nicht:
  await createSimpleRecipe(page, "Nudelgericht");
  await page.goto("/recipes?favorite=true");
  await expect(page.getByRole("link", { name: /Bunter Salat/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Nudelgericht/ })).toHaveCount(0);
});

test("Portionen verändern, Mengen prüfen, auf Standard zurücksetzen, danach neu laden", async ({
  page,
}) => {
  await registerFreshUser(page);
  await createSimpleRecipe(page, "Kuchenteig");

  // ---- Standard (4 Portionen) ----
  const portionsInput = page.getByLabel("Portionen", { exact: true });
  await expect(portionsInput).toHaveValue("4");
  await expect(page.getByText("250 g", { exact: true })).toBeVisible();

  // ---- Auf8 Portionen verdoppeln ----
  await portionsInput.fill("8");
  await expect(page.getByText("500 g", { exact: true })).toBeVisible();
  await expect(page.getByText("Faktor 2")).toBeVisible();

  // ---- Schnellfaktor½× (auf2 Portionen) ----
  await page.getByRole("button", { name: "½×" }).click();
  await expect(page.getByText("125 g", { exact: true })).toBeVisible();

  // ---- Plus-Schalter:2 →3 Portionen ----
  await page
    .getByRole("button", { name: "Eine Einheit mehr Portionen" })
    .click();
  await expect(portionsInput).toHaveValue("3");
  await expect(page.getByText("187,5 g", { exact: true })).toBeVisible();

  // ---- Ungültige Eingabe: verständlicher Hinweis, Anzeige bleibt ----
  await portionsInput.fill("-5");
  await expect(page.getByText("Bitte eine gültige Menge")).toBeVisible();
  await expect(page.getByText("187,5 g", { exact: true })).toBeVisible();

  // ---- Zurücksetzen auf das Original ----
  await page.getByRole("button", { name: "Original" }).click();
  await expect(portionsInput).toHaveValue("4");
  await expect(page.getByText("250 g", { exact: true })).toBeVisible();
  await expect(page.getByText(/Faktor/)).toHaveCount(0);

  // ---- Nach Neuladen gilt wieder der gespeicherte Standard ----
  await portionsInput.fill("8");
  await expect(page.getByText("500 g", { exact: true })).toBeVisible();
  await page.reload();
  await expect(
    page.getByLabel("Portionen", { exact: true }),
  ).toHaveValue("4");
  await expect(page.getByText("250 g", { exact: true })).toBeVisible();

  // Hinweis unter der Zutatenliste:
  await expect(
    page.getByText(
      "Mengen in den Zubereitungsschritten sowie Garzeiten und Temperaturen",
    ),
  ).toBeVisible();
});

test("Re-Import derselben URL zeigt den Duplikathinweis mit Aktionen", async ({
  page,
}) => {
  await registerFreshUser(page);

  // ---- Erster Import ----
  await page.goto("/recipes/import");
  await page
    .getByLabel("Rezept-URL")
    .fill(`http://127.0.0.1:${FIXTURE_PORT}/rezept`);
  await page.getByRole("button", { name: "Rezept laden" }).click();
  await expect(page.getByText("Vorschau – noch nicht gespeichert")).toBeVisible();
  await page.getByLabel("Titel *").fill("Erster Import");
  // Noch kein Duplikat: keine Hinweisbox:
  await expect(page.getByText("Möglicherweise bereits vorhanden")).toHaveCount(0);
  await page.getByRole("button", { name: "Rezept speichern" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { name: "Erster Import" }),
  ).toBeVisible();

  // ---- Re-Import: lesender Hinweis bereits in der Vorschau ----
  await page.goto("/recipes/import");
  await page
    .getByLabel("Rezept-URL")
    .fill(`http://127.0.0.1:${FIXTURE_PORT}/rezept`);
  await page.getByRole("button", { name: "Rezept laden" }).click();
  await expect(page.getByText("Vorschau – noch nicht gespeichert")).toBeVisible();
  const hint = page.getByRole("region", { name: "Mögliche Duplikate" });
  await expect(hint).toBeVisible();
  await expect(hint.getByText("Erster Import")).toBeVisible();
  await expect(hint.getByText("Vorhandenes Rezept öffnen")).toBeVisible();

  // Bearbeiten bleibt möglich (kein Block):
  await expect(page.getByLabel("Titel *")).toBeVisible();

  // ---- Speichern → Dialog mit drei Aktionen ----
  await page.getByRole("button", { name: "Rezept speichern" }).click();
  const dialog = page.getByRole("alertdialog", {
    name: "Rezept möglicherweise bereits vorhanden",
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Erster Import")).toBeVisible();

  // Aktion1: Vorhandenes Rezept öffnen
  await dialog
    .getByRole("button", { name: "Vorhandenes Rezept öffnen" })
    .click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { name: "Erster Import" }),
  ).toBeVisible();

  // ---- Aktion2: Trotzdem als Kopie speichern ----
  await page.goto("/recipes/import");
  await page
    .getByLabel("Rezept-URL")
    .fill(`http://127.0.0.1:${FIXTURE_PORT}/rezept`);
  await page.getByRole("button", { name: "Rezept laden" }).click();
  await expect(
    page.getByRole("region", { name: "Mögliche Duplikate" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Rezept speichern" }).click();
  const dialogAgain = page.getByRole("alertdialog", {
    name: "Rezept möglicherweise bereits vorhanden",
  });
  await expect(dialogAgain).toBeVisible();
  await dialogAgain
    .getByRole("button", { name: "Trotzdem als Kopie speichern" })
    .click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { name: "Import-Testrezept" }),
  ).toBeVisible();

  // Beide Rezepte sind jetzt in der Übersicht:
  await page.goto("/recipes");
  await expect(page.getByRole("link", { name: /Erster Import/ })).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Import-Testrezept/ }),
  ).toBeVisible();

  // ---- Aktion3: Abbrechen schließt den Dialog ohne Speichern ----
  await page.goto("/recipes/import");
  await page
    .getByLabel("Rezept-URL")
    .fill(`http://127.0.0.1:${FIXTURE_PORT}/rezept`);
  await page.getByRole("button", { name: "Rezept laden" }).click();
  await page.getByRole("button", { name: "Rezept speichern" }).click();
  const dialogCancel = page.getByRole("alertdialog");
  await expect(dialogCancel).toBeVisible();
  await dialogCancel.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialogCancel).toHaveCount(0);
  // Im Editor geblieben, nichts gespeichert:
  await expect(page.getByLabel("Titel *")).toBeVisible();
});
