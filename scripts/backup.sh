#!/usr/bin/env bash
# Täglicher PostgreSQL-Dump mit Aufbewahrungsrotation.
#
#   Retention: 7 tägliche Dumps + 4 wöchentliche Dumps
#   Aufruf (VPS, täglich per cron/systemd-timer):
#     BACKUP_DIR=/opt/essensplaner/backups ./scripts/backup.sh
#   Optional Offsite-Kopie:
#     OFFSITE_TARGET=user@backup-host:/srv/backups/essensplaner ./scripts/backup.sh
#
# Dump-Quelle: bevorzugt pg_dump mit $DATABASE_URL (kein Docker nötig),
# sonst der postgres-Container des Produktions-Compose-Stacks.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-$(cd "$(dirname "$0")/.." && pwd)/backups}"
RETAIN_DAILY="${RETAIN_DAILY:-7}"
RETAIN_WEEKLY="${RETAIN_WEEKLY:-4}"
STAMP="$(date +%F)"
WEEKLY_STAMP="W$(date +%G-W%V)"
mkdir -p "$BACKUP_DIR/daily" "$BACKUP_DIR/weekly"

log() { echo "[backup] $*"; }

dump_to() {
  local target="$1"
  if [ -n "${DATABASE_URL:-}" ] && command -v pg_dump >/dev/null 2>&1; then
    pg_dump "$DATABASE_URL" | gzip > "$target"
  elif [ -n "${DATABASE_URL:-}" ] && [ -x "${PG_DUMP_BIN:-}" ]; then
    "$PG_DUMP_BIN" "$DATABASE_URL" | gzip > "$target"
  elif command -v docker >/dev/null 2>&1; then
    local compose_file="$REPO_ROOT/docker/docker-compose.prod.yml"
    docker compose --env-file "${ENV_FILE:-$REPO_ROOT/.env}" -f "$compose_file" \
      exec -T postgres pg_dump -U "${POSTGRES_USER:-essensplaner}" "${POSTGRES_DB:-essensplaner}" | gzip > "$target"
  else
    log "FEHLER: weder pg_dump/DATABASE_URL noch docker verfügbar"
    return 1
  fi
}

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

DAILY_FILE="$BACKUP_DIR/daily/essensplaner-$STAMP.sql.gz"
if [ -f "$DAILY_FILE" ]; then
  log "Dump für heute existiert bereits, überspringe: $DAILY_FILE"
else
  tmp="$DAILY_FILE.tmp"
  dump_to "$tmp"
  gzip -t "$tmp" || { log "FEHLER: Dump beschädigt (gzip-Test)"; rm -f "$tmp"; exit 1; }
  mv "$tmp" "$DAILY_FILE"
  log "Dump geschrieben: $DAILY_FILE ($(du -h "$DAILY_FILE" | cut -f1))"
fi

# Wöchentlicher Snapshot (einmal pro Woche, z. B. montags ausgelöst)
WEEKLY_FILE="$BACKUP_DIR/weekly/essensplaner-$WEEKLY_STAMP.sql.gz"
if [ ! -f "$WEEKLY_FILE" ] && [ "$(date +%u)" -eq "${WEEKLY_DAY:-1}" ]; then
  cp "$DAILY_FILE" "$WEEKLY_FILE"
  log "Wochen-Snapshot: $WEEKLY_FILE"
fi

# Rotation: neueste N behalten (Sortierung nach Dateiname = chronologisch)
rotate() {
  local dir="$1" keep="$2"
  ls -1 "$dir" 2>/dev/null | sort -r | tail -n "+$((keep + 1))" | while read -r f; do
    rm -f "$dir/$f"
    log "rotiert (gelöscht): $dir/$f"
  done
}
rotate "$BACKUP_DIR/daily" "$RETAIN_DAILY"
rotate "$BACKUP_DIR/weekly" "$RETAIN_WEEKLY"

# Optionale Offsite-Kopie (rsync-over-ssh)
if [ -n "${OFFSITE_TARGET:-}" ]; then
  rsync -av --delete "$BACKUP_DIR/" "$OFFSITE_TARGET/"
  log "Offsite-Kopie aktualisiert: $OFFSITE_TARGET"
fi

log "OK – Stand: $(ls -1 "$BACKUP_DIR/daily" | wc -l) täglich, $(ls -1 "$BACKUP_DIR/weekly" | wc -l) wöchentlich"
