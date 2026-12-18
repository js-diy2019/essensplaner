/**
 * Idempotenter Backfill: `recipes.source_url_canonical` für Bestandsdaten.
 *
 *   node scripts/backfill-source-url.ts            # DATENBANK aus DATABASE_URL
 *   node scripts/backfill-source-url.ts --dry-run  # nur zählen, nichts schreiben
 *
 * Setzt die kanonische Vergleichsform für alle Rezepte mit `source_url`,
 * deren Wert fehlt oder abweicht. Rezepte ohne Quell-URL bleiben unberührt;
 * bestehende Zutaten, Schritte und Portionen werden nie verändert.
 * Der Lauf ist idempotent – ein zweiter Durchlauf verändert nichts.
 */
import { canonicalizeSourceUrl } from "../src/lib/recipes/canonical-url.ts";

try {
  process.loadEnvFile();
} catch {
  // keine .env – DATABASE_URL muss gesetzt sein
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL ist nicht gesetzt.");
  process.exit(1);
}

const dryRun = process.argv.includes("--dry-run");

const { Client } = await import("pg");
const client = new Client({ connectionString: databaseUrl });
await client.connect();

try {
  const { rows } = await client.query<{
    id: string;
    source_url: string;
    source_url_canonical: string | null;
  }>(
    "SELECT id, source_url, source_url_canonical FROM recipes WHERE source_url IS NOT NULL ORDER BY created_at, id",
  );

  let set = 0;
  let unchanged = 0;
  let skipped = 0;

  for (const row of rows) {
    const canonical = canonicalizeSourceUrl(row.source_url);
    if (canonical === null) {
      skipped += 1;
      continue;
    }
    if (row.source_url_canonical === canonical) {
      unchanged += 1;
      continue;
    }
    if (!dryRun) {
      await client.query(
        "UPDATE recipes SET source_url_canonical = $1 WHERE id = $2",
        [canonical, row.id],
      );
    }
    set += 1;
  }

  console.log(
    `Backfill ${dryRun ? "(dry-run) " : ""}abgeschlossen: ` +
      `${set} gesetzt, ${unchanged} unverändert, ${skipped} übersprungen ` +
      `(${rows.length} Rezepte mit Quell-URL).`,
  );
} finally {
  await client.end();
}
