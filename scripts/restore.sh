#!/usr/bin/env bash
# Wiederherstellung eines Dumps in eine Zieldatenbank.
#
#   DATABASE_URL='postgresql://…' ./scripts/restore.sh backups/daily/essensplaner-2026-12-13.sql.gz
#   ./scripts/restore.sh <dump> <database-url>
#
# Die Zieldatenbank wird vorher geleert (Schemata public + drizzle werden
# verworfen). Für die Standard-Restore-Prozedur siehe docs/BACKUP-RESTORE.md.
set -euo pipefail

DUMP_FILE="${1:?Usage: restore.sh <dump.sql.gz|dump.dump> <database-url>}"
TARGET_URL="${2:-${DATABASE_URL:?DATABASE_URL oder zweites Argument angeben}}"

log() { echo "[restore] $*"; }

[ -f "$DUMP_FILE" ] || { log "FEHLER: Dump nicht gefunden: $DUMP_FILE"; exit 1; }

# Host-Werkzeuge, sonst die des postgres-Containers (Dumps werden per
# stdin übergeben, damit sie in beiden Fällen gleichermaßen funktionieren).
if command -v psql >/dev/null 2>&1; then
  psql_run() { psql "$@"; }
  restore_run() { pg_restore --no-owner --dbname="$TARGET_URL"; }
elif command -v docker >/dev/null 2>&1; then
  REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
  COMPOSE_FILE="$REPO_ROOT/docker/docker-compose.prod.yml"
  log "psql fehlt lokal – nutze den postgres-Container (URL muss von dort erreichbar sein)"
  psql_run() {
    docker compose --env-file "${ENV_FILE:-$REPO_ROOT/.env}" -f "$COMPOSE_FILE" \
      exec -i postgres psql "$@"
  }
  restore_run() {
    docker compose --env-file "${ENV_FILE:-$REPO_ROOT/.env}" -f "$COMPOSE_FILE" \
      exec -i postgres pg_restore --no-owner --dbname="$TARGET_URL"
  }
else
  log "FEHLER: weder psql noch docker verfügbar"
  exit 1
fi

log "Leere Ziel-Database und lade $DUMP_FILE …"
# Nur `public` vorleeren; `drizzle` (Migrationsbuchhaltung) erzeugt der Dump
# selbst – ein vorheriges CREATE würde pg_restore mit "already exists" stören.
psql_run "$TARGET_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
DROP SCHEMA IF EXISTS public CASCADE;
DROP SCHEMA IF EXISTS drizzle CASCADE;
CREATE SCHEMA public;
SQL

case "$DUMP_FILE" in
  *.dump|*.backup) restore_run < "$DUMP_FILE" ;;
  *.gz)            gunzip -c "$DUMP_FILE" | psql_run "$TARGET_URL" -v ON_ERROR_STOP=1 -q ;;
  *)               psql_run "$TARGET_URL" -v ON_ERROR_STOP=1 -q < "$DUMP_FILE" ;;
esac

log "Verifikation (Tabellenzahl):"
psql_run "$TARGET_URL" -t -A -c "
  SELECT count(*) || ' öffentliche Tabellen'
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE';"
log "OK – Restore abgeschlossen. Anwendung neu starten, damit sie die Daten sieht."
