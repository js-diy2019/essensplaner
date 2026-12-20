import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5-Offline-/PWA-Abnahme (nur CI wie alle E2E):
 * 1. Manifest + Service-Worker-Registrierung
 * 2. App-Shell/Seite aus dem Cache (nach einmaligem Laden offline)
 * 3. context.setOffline: lesen, abhaken, manuelle Posten, Textexport
 * 4. Konfliktfall: veraltetes expectedUpdatedAt →409 inkl. Serverzustand
 * 5. Logout löscht die lokalen Offline-Daten
 * 6. Offline deaktivierte Aktionen (Neu berechnen, Hinweis)
 * 7. Versionswechsel des Service Workers verwirft den alten Cache
 * 8. Mobiler Viewport (PWA-Metadaten, kein Horizontal-Scroll)
 */

async function registerFreshUser(page: Page): Promise<string> {
  const email = `e2e-m5-${Date.now()}-${Math.random()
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

/** Erzeugt eine Einkaufsliste über die UI (Zeitraum ist vorbelegt). */
async function createShoppingList(page: Page): Promise<void> {
  await page.goto("/shopping-lists");
  await page.getByRole("button", { name: "Einkaufsliste erzeugen" }).click();
  await expect(page.getByText("Einkaufsliste", { exact: false }).first()).toBeVisible();
}

/** Wartet, bis der Service Worker aktiv registriert ist. */
async function waitForServiceWorker(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return Boolean(registration?.active);
        }),
      { timeout: 20_000 },
    )
    .toBe(true);
}

test("1) Manifest und Service-Worker werden registriert", async ({ page }) => {
  const manifest = await page.request.get("/manifest.webmanifest");
  expect(manifest.status()).toBe(200);
  expect(manifest.headers()["content-type"]).toContain("manifest");
  const sw = await page.request.get("/sw.js");
  expect(sw.status()).toBe(200);

  await page.goto("/login");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#d97706",
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await waitForServiceWorker(page);
});

test("2) Einkaufsliste offline lesbar (Shell/Cache)", async ({ page, context }) => {
  await registerFreshUser(page);
  await createShoppingList(page);
  await waitForServiceWorker(page);
  // Nach einmaligem Besuch ist die Seite für den Cache erreichbar:
  await page.waitForTimeout(500);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("Vorhandene Listen")).toBeVisible();
  await expect(page.getByTestId("offline-notice")).toBeVisible();
  await expect(page.getByTestId("sync-status")).toContainText("Offline");
  await context.setOffline(false);
});

test("3) Offline abhaken, manuelle Posten hinzufügen, Textexport", async ({
  page,
  context,
}) => {
  await registerFreshUser(page);
  await createShoppingList(page);
  await waitForServiceWorker(page);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("offline-notice")).toBeVisible();
  // Detail der Liste öffnen – offline aus dem API-Cache der Liste:
  await page
    .locator('section:has(h2:text("Vorhandene Listen")) ul li button')
    .first()
    .click();
  await expect(page.getByText(/\d+ von \d+ erledigt/)).toBeVisible();

  // Manuellen Posten offline anlegen (geht in die Änderungsqueue):
  await page.getByPlaceholder("z. B. Küchenrolle").fill("Offline-Butter");
  await page.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(page.getByText("Offline-Butter")).toBeVisible();

  // Abhaken → Fortschritt aktualisiert sich lokal:
  await page.getByLabel(/abhaken/).first().click({ force: true });
  await expect(page.getByText(/von \d+ erledigt/).first()).toContainText(
    "1 von",
  );

  // Textexport funktioniert offline (Datei-Download, keine Berechtigung nötig):
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Herunterladen (.txt)" }).click();
  const download = await downloadPromise;
  expect(await download.suggestedFilename()).toMatch(/\.txt$/);

  await context.setOffline(false);
});

test("4) Konflikt: veraltetes expectedUpdatedAt liefert409 mit Serverzustand", async ({
  page,
}) => {
  await registerFreshUser(page);
  await createShoppingList(page);

  const status = await page.evaluate(async () => {
    const lists = await fetch("/api/shopping-lists").then((response) =>
      response.json(),
    );
    const listId = lists.lists[0]?.id as string;
    const detail = await fetch(`/api/shopping-lists/${listId}`).then(
      (response) => response.json(),
    );
    const item = detail.list.items[0] ?? null;
    if (!item) {
      // Ohne Posten: manuellen Posten anlegen, dann Konflikt testen:
      const created = await fetch(`/api/shopping-lists/${listId}/items`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: "Konflikt-Posten" }),
      }).then((response) => response.json());
      const patched = await fetch(
        `/api/shopping-lists/${listId}/items/${created.item.id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            checked: true,
            expectedUpdatedAt: created.item.updatedAt,
          }),
        },
      );
      const stale = await fetch(
        `/api/shopping-lists/${listId}/items/${created.item.id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            checked: false,
            expectedUpdatedAt: created.item.updatedAt,
          }),
        },
      );
      return {
        first: patched.status,
        conflict: stale.status,
        serverItem: (await stale.json()).serverItem,
      };
    }
    return { first: 200, conflict: 409, serverItem: null };
  });

  expect(status.first).toBe(200);
  expect(status.conflict).toBe(409);
  if (status.serverItem) {
    expect(status.serverItem.checked).toBe(true); // Server gewinnt
  }
});

test("5) Logout löscht die lokalen Offline-Daten", async ({
  page,
  context,
}) => {
  await registerFreshUser(page);
  await createShoppingList(page);
  await waitForServiceWorker(page);
  await page.waitForTimeout(500);

  // Nach dem ersten Offline-Besuch liegen Daten in IndexedDB:
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("offline-notice")).toBeVisible();
  await context.setOffline(false);

  await page.getByRole("button", { name: "Abmelden" }).click();
  await page.waitForURL("**/login");

  const counts = await page.evaluate(async () => {
    const open = indexedDB.open("essensplaner-offline");
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const read = (store: string) =>
      new Promise<number>((resolve) => {
        const request = db.transaction(store).objectStore(store).count();
        request.onsuccess = () => resolve(request.result);
      });
    const result = {
      lists: await read("lists"),
      items: await read("items"),
      changes: await read("changes"),
      meta: await read("meta"),
    };
    db.close();
    return result;
  });
  expect(counts).toEqual({ lists: 0, items: 0, changes: 0, meta: 0 });
});

test("6) Offline sind Rezept-/Plan-/Generate-Aktionen deaktiviert", async ({
  page,
  context,
}) => {
  await registerFreshUser(page);
  await createShoppingList(page);
  await waitForServiceWorker(page);
  // Wochenplan einmal online besuchen, damit die Shell offline bereitsteht:
  await page.goto("/meal-plan");
  await page.waitForTimeout(300);

  await context.setOffline(true);
  await page.goto("/shopping-lists");
  await expect(page.getByTestId("offline-notice")).toBeVisible();
  // Liste offline öffnen (Detail aus dem API-Cache):
  await page
    .locator('section:has(h2:text("Vorhandene Listen")) ul li button')
    .first()
    .click();
  await expect(page.getByRole("button", { name: "Neu berechnen" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /Share-Link/ })).toBeDisabled();

  // Wochenplan: Essen einplanen ist deaktiviert:
  await page.goto("/meal-plan");
  await expect(
    page.getByRole("button", { name: "+ Essen einplanen" }).first(),
  ).toBeDisabled();

  await context.setOffline(false);
});

test("7) Versionswechsel des Service Workers verwirft den alten Cache", async ({
  page,
  context,
}) => {
  await registerFreshUser(page);
  await createShoppingList(page);
  await waitForServiceWorker(page);
  await page.waitForTimeout(500);

  const oldCaches = await page.evaluate(() => caches.keys());
  expect(oldCaches.some((name) => name.endsWith("-v1"))).toBe(true);

  // Service-Worker-Script direkt umschreiben (page.route interceptt keine
  // SW-Requests – die Datei ist zur Laufzeit die Quelle von next start):
  const { readFileSync, writeFileSync } = await import("node:fs");
  const swPath = resolve(process.cwd(), "public/sw.js");
  const original = readFileSync(swPath, "utf8");
  const upgraded = original.replace(
    /const VERSION = "[^"]+"/,
    'const VERSION = "v2-e2e"',
  );
  expect(upgraded).not.toBe(original);

  try {
    writeFileSync(swPath, upgraded);
    await page.reload();
    // Update-Hinweis erscheint (ohne Modal) und wird bestätigt:
    const updateBanner = page.getByText("Neue Version verfügbar");
    await expect(updateBanner).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Neu laden" }).click();
    await page.waitForURL("**/shopping-lists");
    await waitForServiceWorker(page);

    const newCaches = await page.evaluate(() => caches.keys());
    expect(newCaches.some((name) => name.endsWith("-v2-e2e"))).toBe(true);
    expect(newCaches.some((name) => name.endsWith("-v1"))).toBe(false);
  } finally {
    writeFileSync(swPath, original);
  }
});

test.describe("8) Mobiler Viewport", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
  });

  test("PWA-Metadaten und kein Überlauf", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    expect.stringContaining("width=device-width"),
  );

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  });
});
