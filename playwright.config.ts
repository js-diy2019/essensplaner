import { defineConfig, devices } from "@playwright/test";

/**
 * E2E-Tests laufen gegen einen eigenen Server auf Port 3100 mit der
 * Testdatenbank (nie gegen Entwicklungs-/Produktionsdaten).
 *
 * Der Server wird bei jedem Lauf frisch gebaut und gestartet
 * (reuseExistingServer: false), damit nie ein veraltetes Build getestet wird.
 *
 * In Umgebungen ohne Zugriff auf die Playwright-Browser-CDN (z. B. Sandboxes)
 * können stattdessen vorhandene Binaries angegeben werden:
 *   PLAYWRIGHT_CHROMIUM_EXECUTABLE=/pfad/zum/chromium
 *   PLAYWRIGHT_CHROMIUM_LIB_PATH=/pfad/zu/bibliotheken   (optional, LD_LIBRARY_PATH)
 * In CI bleibt das standard Vorgehen: `npx playwright install --with-deps chromium`.
 */
try {
  // Lädt .env, damit TEST_DATABASE_URL lokal verfügbar ist.
  process.loadEnvFile();
} catch {
  // keine .env vorhanden (z. B. CI) – Umgebungsvariablen reichen dort.
}

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const libPath = process.env.PLAYWRIGHT_CHROMIUM_LIB_PATH;

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    "TEST_DATABASE_URL ist nicht gesetzt – E2E-Tests laufen nur gegen die Testdatenbank.",
  );
}

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100",
    locale: "de-DE",
    trace: "retain-on-failure",
    ...(executablePath
      ? {
          launchOptions: {
            executablePath,
            args: [
              "--no-sandbox",
              "--disable-setuid-sandbox",
              "--disable-gpu",
              "--disable-dev-shm-usage",
            ],
            ...(libPath
              ? { env: { ...process.env, LD_LIBRARY_PATH: libPath } }
              : {}),
          },
        }
      : {}),
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: "pnpm build && pnpm start",
    url: "http://localhost:3100/api/health",
    reuseExistingServer: false,
    timeout: 240_000,
    env: {
      ...process.env,
      PORT: "3100",
      // Immer die Testdatenbank – strikte Trennung von Entwicklungsdaten.
      DATABASE_URL: testDatabaseUrl,
      AUTH_SECRET: process.env.AUTH_SECRET ?? "e2e-secret",
      AUTH_URL: "http://localhost:3100",
      APP_URL: "http://localhost:3100",
      REGISTRATION_ENABLED: "true",
      // Hohe Limits, damit mehrere Testläufe nicht am Limiter scheitern.
      REGISTER_RATE_LIMIT: "1000",
      LOGIN_RATE_LIMIT: "1000",
      // E2E-Importtest: der lokale Fixture-Server auf 127.0.0.1 muss
      // erreichbar sein; Limits hoch, damit der Ablauf nicht scheitert.
      IMPORT_ALLOW_PRIVATE_HOSTS: "true",
      IMPORT_RATE_LIMIT: "1000",
      IMPORT_HOST_RATE_LIMIT: "1000",
    },
  },
});
