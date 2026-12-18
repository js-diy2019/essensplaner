#!/usr/bin/env bash
# Ein-Befehl-Deployment auf dem VPS (auch aus GitHub Actions auslösbar).
#
#   ./scripts/deploy.sh <image-tag>        # z. B. Commit-Kürzel aus CI
#   APP_IMAGE=<tag> ./scripts/deploy.sh    # oder als Umgebung
#
# Ablauf: Image ziehen → Migrations-Job → Web-Dienst → Healthcheck.
# Rollback: vorherigen Tag erneut ausführen (letzter Stand: .last-image).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

COMPOSE_FILE="docker/docker-compose.prod.yml"
IMAGE="${1:-${APP_IMAGE:-}}"
[ -n "$IMAGE" ] || { echo "Usage: deploy.sh <image-tag>" >&2; exit 1; }

COMPOSE=(docker compose --env-file "${ENV_FILE:-$REPO_ROOT/.env}" -f "$COMPOSE_FILE")

log() { echo "[deploy] $*"; }

export APP_IMAGE="$IMAGE"
log "Deploye Image: $IMAGE"

# Vorherigen Stand merken (für Rollback)
if [ -f .last-image ]; then
  PREVIOUS="$(cat .last-image)"
  log "Vorheriger Stand: $PREVIOUS"
fi

"${COMPOSE[@]}" pull web migrate
"${COMPOSE[@]}" up -d migrate web

# Warten auf Healthcheck (max. 90 s)
log "Warte auf /api/health …"
for i in $(seq 1 45); do
  if curl -fsS http://localhost:8080/api/health >/dev/null 2>&1; then
    echo "$IMAGE" > .last-image
    log "OK – Deployment aktiv (Healthcheck grün)."
    exit 0
  fi
  sleep 2
done

log "FEHLER: Healthcheck schlägt nach 90 s an."
log "Rollback:  ./scripts/deploy.sh ${PREVIOUS:-<vorheriger-tag>}"
exit 1
