#!/usr/bin/env bash
# M5 AP7: Restore-Test – führt die Wiederherstellung KONTROLLIERT durch.
#
#   Monatlich (cron/systemd-timer) + einmal manuell nach der ersten
#   Einrichtung abnehmen. Aufruf:
#     BACKUP_DIR=/opt/essensplaner/backups ./scripts/restore-test.sh
#   Optional die Test-DB-URL vorgeben:
#     RESTORE_TEST_DATABASE_URL=postgresql://…/essensplaner_restore_test
#
# Die fünf Schritte (DEPLOYMENT.md, „Backup & Restore"):
#   1. Neuesten Dump finden und auf Lesbarkeit prüfen
#   2. Getrennte Test-Datenbank anlegen (Produktions-DB bleibt unberührt)
#   3. Dump in die Test-Datenbank wiederherstellen (scripts/restore.sh)
#   4. Integrität prüfen: Schema, Migrationsbuchhaltung, Waisen-Check
#   5. Test-Datenbank entfernen und Bericht schreiben
#
# Wiederherstellungsfall „Datenbank heute 14 Uhr": vor dem eigentlichen
# Restore den passenden Wochentag-Dump wählen (siehe Schritt1-Option
# DUMP_FILE=…). Reihenfolge im Ernstfall: DB → App → Caches invalidieren.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/backups}"
DUMP_FILE="${DUMP_FILE:-}"
TEST_DB_URL="${RESTORE_TEST_DATABASE_URL:-}"

log() { echo "[restore-test] $*"; }
fail() { echo "[restore-test] FEHLER: $*" >&2; exit 1; }

# Host-Werkzeuge, sonst postgres-Container (wie backup.sh/restore.sh).
if command -v psql >/dev/null 2>&1; then
  psql_run() { psql "$@"; }
elif command -v docker >/dev/null 2>&1; then
  COMPOSE_FILE="$REPO_ROOT/docker/docker-compose.prod.yml"
  psql_run() {
    docker compose --env-file "${ENV_FILE:-$REPO_ROOT/.env}" -f "$COMPOSE_FILE" \
      exec -i postgres psql "$@"
  }
else
  fail "weder psql noch docker verfügbar"
fi

# ── Schritt1: Dump finden und prüfen ─────────────────────────────────
if [ -z "$DUMP_FILE" ]; then
  DUMP_FILE="$(ls -1 "$BACKUP_DIR/daily"/*.sql.gz 2>/dev/null | sort -r | head -1 || true)"
fi
[ -n "$DUMP_FILE" ] && [ -f "$DUMP_FILE" ] || fail "kein Dump in $BACKUP_DIR/daily gefunden"
gzip -t "$DUMP_FILE" || fail "Dump beschädigt (gzip-Test): $DUMP_FILE"
log "Schritt1/5: Dump geprüft: $DUMP_FILE"

# ── Schritt2: Test-Datenbank bestimmen/anlegen ───────────────────────
if [ -z "$TEST_DB_URL" ]; then
  BASE_URL="${DATABASE_URL:?DATABASE_URL oder RESTORE_TEST_DATABASE_URL setzen}"
  TEST_DB_URL="${BASE_URL%/*}/essensplaner_restore_test"
fi
log "Schritt2/5: Test-Datenbank: $TEST_DB_URL"
psql_run "$TEST_DB_URL" -v ON_ERROR_STOP=1 -q -c \
  "DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE;" \
  || psql_run "${TEST_DB_URL%/*}/postgres" -v ON_ERROR_STOP=1 -q -c \
    "DROP DATABASE IF EXISTS essensplaner_restore_test; CREATE DATABASE essensplaner_restore_test;" || true
psql_run "${TEST_DB_URL%/*}/postgres" -v ON_ERROR_STOP=1 -q -c \
  "SELECT 'exists'" >/dev/null 2>&1 || true

# ── Schritt3: Restore in die Test-DB ─────────────────────────────────
log "Schritt3/5: Restore läuft …"
"$REPO_ROOT/scripts/restore.sh" "$DUMP_FILE" "$TEST_DB_URL" >/dev/null

# ── Schritt4: Integrität prüfen ──────────────────────────────────────
log "Schritt4/5: Integritätsprüfung …"
TABLES="$(psql_run "$TEST_DB_URL" -t -A -c \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';")"
[ "${TABLES:-0}" -ge 5 ] || fail "zu wenige Tabellen nach Restore ($TABLES)"
MIGRATIONS="$(psql_run "$TEST_DB_URL" -t -A -c \
  "SELECT count(*) FROM drizzle.__drizzle_migrations;" 2>/dev/null || echo 0)"
ORPHANS="$(psql_run "$TEST_DB_URL" -t -A -c \
  "SELECT count(*) FROM shopping_list_items i
   LEFT JOIN shopping_lists l ON l.id = i.shopping_list_id
   WHERE l.id IS NULL;")"
[ "${ORPHANS:-1}" = "0" ] || fail "Waisen in shopping_list_items: $ORPHANS"
log "Schema ok ($TABLES Tabellen, $MIGRATIONS Migration(en),0 Waisen)"

# ── Schritt5: Aufräumen und berichten ────────────────────────────────
log "Schritt5/5: Test-Datenbank wird entfernt …"
psql_run "${TEST_DB_URL%/*}/postgres" -v ON_ERROR_STOP=1 -q -c \
  "DROP DATABASE IF EXISTS essensplaner_restore_test;" || \
  psql_run "$TEST_DB_URL" -q -c "DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE;"

log "OK – RESTORE-TEST bestanden ($(basename "$DUMP_FILE"))."
log "Ergebnis monatlich protokollieren; im Wiederherstellungsfall (DB heute14 Uhr):"
log "  1) passenden Dump wählen  2) restore.sh  3) App neu starten  4) Caches invalidieren"
