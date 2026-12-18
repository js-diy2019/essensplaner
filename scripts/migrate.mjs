#!/usr/bin/env node
/**
 * Einmaliger Migrationslauf (Produktions-Container, CI, lokale Devs).
 *
 * Bewusst nur `pg` statt drizzle-orm: Das Skript läuft im Production-Image
 * als eigener Prozess und darf keine Pakete voraussetzen, die Next nur für
 * den App-Server mittraced. Semantik ist exakt die von drizzle-kit migrate:
 *   - Buchhaltung in drizzle.__drizzle_migrations (hash = sha256 der Datei,
 *     created_at = Journal-Eintrag "when") → beide Werkzeuge sind austauschbar
 *   - Anwendung nur, wenn created_at neuer ist als der letzte Stand
 *   - alle ausstehenden Migrationen in EINER Transaktion (atomar)
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

// Relativ zum Skript (nicht zum cwd) → funktioniert in jedem Arbeitsverzeichnis
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.resolve(scriptDir, "..", "drizzle");
const journalPath = path.join(migrationsFolder, "meta", "_journal.json");

if (!fs.existsSync(journalPath)) {
  console.error(`[migrate] Fehler: ${journalPath} fehlt`);
  process.exit(1);
}

const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
const migrations = journal.entries.map((entry) => {
  const sqlPath = path.join(migrationsFolder, `${entry.tag}.sql`);
  const content = fs.readFileSync(sqlPath, "utf8");
  return {
    tag: entry.tag,
    when: entry.when,
    hash: crypto.createHash("sha256").update(content).digest("hex"),
    statements: entry.breakpoints
      ? content.split("--> statement-breakpoint")
      : [content],
  };
});

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("CREATE SCHEMA IF NOT EXISTS drizzle");
  await client.query(`
    CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);

  const lastResult = await client.query(
    "SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1"
  );
  const lastCreatedAt = lastResult.rows[0]
    ? Number(lastResult.rows[0].created_at)
    : null;

  const pending = migrations.filter(
    (migration) => lastCreatedAt === null || lastCreatedAt < migration.when
  );

  if (pending.length === 0) {
    console.log("[migrate] Datenbank ist auf dem neuesten Stand");
  } else {
    await client.query("BEGIN");
    try {
      for (const migration of pending) {
        for (const statement of migration.statements) {
          if (statement.trim().length > 0) {
            await client.query(statement);
          }
        }
        await client.query(
          `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)`,
          [migration.hash, migration.when]
        );
        console.log(`[migrate] angewandt: ${migration.tag}`);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
    console.log("[migrate] migrations applied successfully");
  }
} catch (error) {
  console.error(`[migrate] Fehler: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
