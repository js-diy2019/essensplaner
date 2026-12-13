/**
 * Globaler Vitest-Setup:
 * - lädt die .env-Datei (Vitest tut das nicht automatisch)
 * - erzwingt eine separate Testdatenbank (TEST_DATABASE_URL) und stellt
 *   sicher, dass die Anwendung niemals gegen Entwicklungs- oder
 *   Produktionsdatenbanken läuft
 * - setzt die für Tests nötigen Umgebungsvariablen
 */
try {
  process.loadEnvFile();
} catch {
  // .env existiert nicht – TEST_DATABASE_URL-Meldung unten greift.
}

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error(
    "TEST_DATABASE_URL ist nicht gesetzt. Tests laufen ausschließlich " +
      "gegen eine separate Testdatenbank – bitte .env prüfen.",
  );
}

// Anwendung IMMER auf die Testdatenbank zeigen (nie DATABASE_URL von Hand).
process.env.DATABASE_URL = testDatabaseUrl;
process.env.AUTH_SECRET ??= "test-secret-nur-für-tests";
process.env.AUTH_URL ??= "http://localhost:3000";
process.env.APP_URL ??= "http://localhost:3000";
process.env.REGISTRATION_ENABLED ??= "true";
