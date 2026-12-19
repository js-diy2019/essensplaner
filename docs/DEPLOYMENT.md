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
| `IMPORT_RATE_LIMIT`          | Optional, Default `10` je Benutzer/60 s (Import)             |
| `IMPORT_HOST_RATE_LIMIT`     | Optional, Default `30` je Ziel-Host/600 s                    |
| `IMPORT_FETCH_TIMEOUT_MS`    | Optional, Default `10000` (Gesamt-Timeout je Import)         |
| `IMPORT_MAX_BYTES`           | Optional, Default `2097152` (2 MiB Antwortlimit)             |
| `IMPORT_MAX_REDIRECTS`       | Optional, Default `3`                                        |
| `IMPORT_MAX_CONCURRENT`      | Optional, Default `4`                                        |
| `BACKUP_DIR`, `OFFSITE_TARGET` | Optional für `scripts/backup.sh`                           |

**Wichtig für den Import (SSRF-Schutz):** `IMPORT_ALLOW_PRIVATE_HOSTS` darf in
Produktion **nie** gesetzt sein (Default gesperrt). Die Limits gelten
prozesslokal pro App-Instanz (siehe `docs/IMPORT.md`).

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

## 7. Migration & Backfill (M3)

Das Datenmodul von M3 (Tags, Favoriten, `source_url_canonical`) wird wie
folgt eingespielt – **immer erst nach einem Backup**:

```bash
# 0. Backup (siehe BACKUP-RESTORE.md)
./scripts/backup.sh

# 1. Migration gegen eine LEERE Testdatenbank prüfen:
TEST_DATABASE_URL=postgresql://…/essensplaner_empty pnpm db:migrate

# 2. … und gegen eine Testdatenbank MIT Bestandsdaten prüfen:
TEST_DATABASE_URL=postgresql://…/essensplaner_test pnpm db:migrate

# 3. Migration auf der Produktionsdatenbank:
pnpm db:migrate

# 4. Backfill der kanonischen Quell-URL (idempotent, dry-run zuerst):
pnpm db:backfill --dry-run  # nur zählen, nichts schreiben
pnpm db:backfill            # Real-Lauf

# 5. App-Update + Healthcheck (deploy.sh), danach produktiver Smoke:
#    Rezept anlegen, Portionen skalieren, Tag vergeben, Favorit setzen,
#    Suche/Filter prüfen, Duplikatfall (gleiche Quelle erneut importieren
#    →409 mit Kandidaten) und Aufräumen (Testrezepte löschen).
```

Der Backfill verändert ausschließlich `source_url_canonical`; Rezeptmengen,
Zutaten und Schritte bleiben unangetastet (Test:
`tests/integration/backfill.test.ts`).

## 8. Akzeptanztest (M1 + M2 + M3 + M4)

Automatisierter Kern-Check gegen eine laufende Instanz (kein Browser nötig):

```bash
BASE_URL=https://<domain> ./scripts/acceptance.sh
# optional: vollständige Import-Vorschau gegen eine kontrollierte Seite
SMOKE_IMPORT_URL=https://…/rezept.html BASE_URL=https://<domain> ./scripts/acceptance.sh
```

Das Skript prüft Healthcheck, Anonym-Weiterleitung, Registrierung, Login,
Rezept-CRUD, M3 (Tags, Suche/Tag-/Favoritenfilter, idempotente
Favoriten-Routen, Duplikat-`409` mit `allowDuplicateSource`), M4
(Wochenplan-/Einkaufslisten-Seiten, Plan-Eintrag, Listen-Erzeugung mit
Kategorisierung, Abhaken, Share-Token öffentlich lesbar bzw. nach
Deaktivierung `404`, Zeitraum- und Session-Regeln), die kontrollierte
Ablehnung interner Import-URLs und (optional) eine Import-Vorschau ohne
DB-Eintrag; Exit-Code 0 = alles grün (40 Checks).

Manuell in einem privaten Browserfenster auf der Produktivdomain prüfen:

1. **Rezept-CRUD (M1):** Registrieren → Anmelden → Rezept ansehen/bearbeiten/
   löschen → Abmelden → Zugriff ohne Session wird auf `/login` umgeleitet;
   anschließend `REGISTRATION_ENABLED=false` testen (Registrierung verweigert,
   Login läuft).
2. **URL-Import (M2):** Angemeldet unter `/recipes/import` die URL einer
   öffentlich erreichbaren Rezeptseite mit strukturierten Daten laden →
   Vorschau mit sichtbaren Hinweisen („noch nicht gespeichert“) → ein Feld
   korrigieren → „Rezept speichern“ → Detailansicht zeigt das Rezept, es
   erscheint in der Übersicht. Danach einen ungültigen Link testen
   (verständliche Fehlermeldung, nichts wird gespeichert). Als kontrollierte
   Testseite ohne Abhängigkeit von Drittanbietern eignet sich eine eigene
   statische Seite mit JSON-LD (Fixture aus `tests/fixtures/import/`).

**M2 ohne Schemaänderung:** Das M1-Schema (`source_url`, `source_name`,
`servings` etc.) deckt den Import ab – es läuft keine zusätzliche Migration;
vor jedem Deploy weiterhin `./scripts/backup.sh` (siehe `docs/BACKUP-RESTORE.md`).

Nach einem M2-Deploy zusätzlich prüfen: Import-API antwortet mit
`401 UNAUTHENTICATED` ohne Session und liefert mit Session eine Vorschau,
ohne dass in `recipes` ein Eintrag entsteht (`SELECT count(*) FROM recipes;`).

**M3-Manuellcheck (nach Migration + Backfill):** Portionen in der
Detailansicht ändern (Mengen ändern sich, nach Reload wieder Standard),
Tag vergeben und in Übersicht/Detail sehen, Suche/Tag-/Favoritenfilter
prüfen, Stern-Favorit schalten, dieselbe Import-URL ein zweites Mal
speichern → Dialog mit „Vorhandenes Rezept öffnen“/„Trotzdem als Kopie“/
„Abbrechen“, danach Testrezepte über das Skript bzw. die UI löschen
(Cascade räumt Tags und Favoriten auf).

**M4-Manuellcheck (nach Migration0003):** Unter `/meal-plan` ein Rezept
in der aktuellen Woche einplanen → über „Einkaufsliste“ die Liste für
dieselbe Woche erzeugen → Posten erscheinen in Kategorien mit Menge,
abgehakte Posten zählen im Fortschritt → „Als Text kopieren“ nutzbar →
„Share-Link aktivieren“ und den Link in einem privaten Fenster ohne
Session öffnen (Nur-Leseansicht ohne Bearbeitungsaktionen) → nach
„Share-Link deaktivieren“ liefert der Link404.

> **Status M3/M4:** „code complete, Produktionsabnahme offen“ – die
> Migrations- und Backfill-Schritte in §7 (inkl. der M4-Migration
> `0003` für `share_token`, angewendet über `pnpm db:migrate`, ohne
> Backfill) sowie der produktive Smoke-Test wurden ohne VPS-Zugang noch
> nicht auf einem echten Produktionssystem ausgeführt.
