# Deployment (VPS)

Produktions-Stack: **Caddy (HTTPS) → Next.js (Docker, non-root, standalone) → PostgreSQL**,
Migrationen laufen als einmaliger Container vor dem Web-Dienst. Datenbank und App
sind ausschließlich intern erreichbar (kein öffentlicher PostgreSQL-Port).

## 1. VPS-Grundsetup

```bash
# Debian/Ubuntu, Root oder sudo
apt update && apt install -y git curl ca-certificates

# Docker + Compose Plugin
curl -fsSL https://get.docker.com | sh
usermod -aG docker "$SUDO_USER"   # danach neu einloggen

# psql/pg_restore für Backup- und Restore-Skripte (Fallback ohne Docker)
apt install -y postgresql-client

# Datenverzeichnis und Repositories
mkdir -p /opt/essensplaner/{backups,postgres}
git clone <repo-url> /opt/essensplaner/app
cd /opt/essensplaner/app

# DNS: A/AAAA-Eintrag der Domain auf die VPS-IP (für Caddy/Let's Encrypt)
```

## 2. Konfiguration (`.env`, nie im Repository)

```bash
cp .env.example .env
chmod 600 .env
```

| Variabele (Produktiv)        | Zweck                                                        |
| ---------------------------- | ------------------------------------------------------------ |
| `DATABASE_URL`               | App → Postgres (intern, z. B. `postgres://…@postgres:5432/…`) |
| `TEST_DATABASE_URL`          | nur CI/Tests – im Produktivbetrieb leer lassen              |
| `POSTGRES_USER/PASSWORD/DB`  | Container-Setup der Datenbank                                |
| `AUTH_SECRET`                | `openssl rand -base64 32`                                    |
| `AUTH_URL`                   | `https://<domain>`                                           |
| `APP_DOMAIN`                 | z. B. `example.de` (Caddy-Host, TLS-Subdomain-Rechte)        |
| `APP_IMAGE`                  | konkretes Image-Tag, z. B. `ghcr.io/<owner>/essensplaner:<sha>` |
| `REGISTRATION_ENABLED`       | `true`/`false` – schaltet die Registrierung ab               |
| `RATE_LIMIT_ENABLED`         | In Produktion `true` (Default)                               |
| `BACKUP_DIR`, `OFFSITE_TARGET` | Optional für `scripts/backup.sh`                           |

## 3. Build & Tag des App-Images

Lokal (oder in CI, siehe `.github/workflows/ci.yml`):

```bash
docker build -f docker/Dockerfile -t ghcr.io/<owner>/essensplaner:<git-sha> .
docker push ghcr.io/<owner>/essensplaner:<git-sha>
```

CI taggt jedes gebaute Image mit dem Commit (`main`-Push) und kann das
Deployment auslösen (Job `deploy`, benötigt die Secrets `VPS_HOST`, `VPS_USER`,
`VPS_SSH_KEY`).

## 4. Ein-Befehl-Deploy

```bash
cd /opt/essensplaner/app
git pull --ff-only
./scripts/deploy.sh <image-tag>
```

`deploy.sh`: `docker compose pull` → Migrations-Job (`migrate`) → `web` →
Warten auf `GET /api/health` (max. 90 s). Der letzte erfolgreiche Stand wird in
`.last-image` notiert.

Erster Start von Hand:

```bash
docker compose --env-file .env -f docker/docker-compose.prod.yml up -d postgres
docker compose --env-file .env -f docker/docker-compose.prod.yml run --rm migrate
docker compose --env-file .env -f docker/docker-compose.prod.yml up -d caddy web
docker compose --env-file .env -f docker/docker-compose.prod.yml ps
curl -fsS http://localhost:8080/api/health
```

## 5. Rollback

```bash
./scripts/deploy.sh "$(cat .last-image)"     # vorherigen Stand erneut ausführen
# oder manuell:
APP_IMAGE=<vorheriges-tag> docker compose --env-file .env \
  -f docker/docker-compose.prod.yml up -d --force-recreate web
```

Migrationen sind vorwärtsgerichtet; bei Rückforderung alten App-Stands mit
neuer Migration nur das Image zurückrollen (Schema bleibt kompatibel, solange
die Migrationsnummer nicht über dem alten Stand liegt – im Zweifel
`docs/BACKUP-RESTORE.md` nutzen).

## 6. Betrieb & Monitoring

- **Healthcheck:** `curl -fsS https://<domain>/api/health` → `{"status":"ok"}`
  (von Compose für den `web`-Dienst genutzt; Caddy gibt den Pfad an App durch).
- **Logs:** `docker compose -f docker/docker-compose.prod.yml logs -f web`
  (App) bzw. `… logs -f postgres caddy`. Keine Secrets in Logs (Passwörter
  werden nie geloggt; Session-Cookies laufen über `HttpOnly`).
- **Zertifikate:** Caddy beantragt automatisch Let's-Encrypt-Zertifikate
  (`tls internal` nur für lokale Tests ohne Domain).
- **Registrierung abschalten:** `REGISTRATION_ENABLED=false` in `.env`, dann
  `docker compose … up -d --force-recreate web`.
- **Backups:** täglicher Timer, siehe `docs/BACKUP-RESTORE.md`.

## 7. Akzeptanztest vor M2

Manuell in einem privaten Browserfenster auf der Produktivdomain prüfen:
Registrieren → Anmelden → Rezept ansehen/bearbeiten/löschen → Abmelden →
Zugriff ohne Session wird auf `/login` umgeleitet; anschließend
`REGISTRATION_ENABLED=false` testen (Registrierung verweigert, Login läuft).
