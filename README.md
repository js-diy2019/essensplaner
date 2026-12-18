# essensplaner

[![CI](https://github.com/js-diy2019/essensplaner/actions/workflows/ci.yml/badge.svg)](https://github.com/js-diy2019/essensplaner/actions/workflows/ci.yml)

Rezeptverwaltung für den eigenen Haushalt: Registrieren, anmelden, Rezepte mit Zutaten
und Zubereitungsschritten anlegen, bearbeiten und löschen. Milestone **M1** (Walking
Skeleton & manueller Rezepteditor).

## Stack

- Next.js (App Router) + React + TypeScript, Tailwind CSS
- PostgreSQL + Drizzle ORM (Migrationen)
- Auth.js (NextAuth v5, Credentials + JWT-Session)
- Zod (Validierung, gemeinsam für API und Formulare)
- pnpm, Vitest (+ React Testing Library), Playwright
- Docker Compose (lokal), Caddy + Docker Compose (VPS), GitHub Actions (CI)

## Voraussetzungen

- Node.js ≥ 22 (siehe `.nvmrc`), pnpm ≥ 10 (`corepack enable`)
- Docker + Docker Compose (PostgreSQL lokal)
- Für Produktion: einen Linux-VPS mit Docker, einer Domain und DNS-Eintrag

## Lokale Installation

```bash
cp .env.example .env            # Werte anpassen, AUTH_SECRET erzeugen:
openssl rand -base64 32         # → in AUTH_SECRET eintragen
pnpm install
docker compose up -d            # startet PostgreSQL (5432) + Test-PostgreSQL (5433)
pnpm db:migrate                 # legt das Schema ausschließlich über Migrationen an
pnpm dev                        # http://localhost:3000
```

Die Entwicklungsdatenbank (`DATABASE_URL`, Port 5432) und die Testdatenbank
(`TEST_DATABASE_URL`, Port 5433) sind strikt getrennt – Integrationstests laufen
ausschließlich gegen die Testdatenbank.

## Umgebungsvariablen

| Variable               | Beschreibung                                                        |
| ---------------------- | ------------------------------------------------------------------- |
| `DATABASE_URL`         | PostgreSQL-Verbindungsstring der Anwendung                          |
| `TEST_DATABASE_URL`    | Separater Datenbank-String **nur** für Integrationstests            |
| `AUTH_SECRET`          | Signaturschlüssel für Auth.js-Sessioncookies (`openssl rand -base64 32`) |
| `AUTH_URL`             | Basis-URL der App (Auth-Callbacks), z. B. `https://domain.tld`      |
| `APP_URL`              | Basis-URL für interne Weiterleitungen/Links                         |
| `REGISTRATION_ENABLED` | `true`/`false` – schaltet die öffentliche Registrierung ab          |
| `IMPORT_RATE_LIMIT`    | Importversuche je Benutzer/60 s (Default `10`), siehe `docs/IMPORT.md` |

`.env.example` enthält nur Platzhalter; echte Zugangsdaten liegen in `.env`
(gitignore) bzw. auf dem VPS in `/opt/essensplaner/.env` (Dateirechte 600).

## Skripte

| Befehl             | Zweck                                             |
| ------------------ | ------------------------------------------------- |
| `pnpm dev`         | Entwicklungsserver                                |
| `pnpm build`       | Produktionsbuild (Standalone-Output)              |
| `pnpm start`       | Produktionsserver                                 |
| `pnpm lint`        | ESLint                                            |
| `pnpm typecheck`   | TypeScript-Prüfung ohne Emit                      |
| `pnpm test`        | Unit- + Integrationstests (Vitest)                |
| `pnpm test:e2e`    | End-to-End-Tests (Playwright)                     |
| `pnpm db:generate` | Migrationen aus dem Schema erzeugen               |
| `pnpm db:migrate`  | Migrationen auf die Datenbank anwenden             |
| `./scripts/backup.sh`   | Täglicher Dump + Rotation (7 täglich / 4 wöchentlich) |
| `./scripts/restore.sh`  | Dump in eine Zieldatenbank wiederherstellen       |
| `./scripts/deploy.sh`   | Ein-Befehl-Deploy auf dem VPS (mit Healthcheck)   |

## Tests

```bash
pnpm test          # Unit + Integration (braucht TEST_DATABASE_URL, leere Test-DB)
pnpm test:e2e      # Playwright: baut die App, startet sie auf Port 3100 gegen
                   # die Test-DB und führt den Komplettlauf durch
```

Ohne Zugang zum Playwright-Browser-CDN (Sandbox/Intranet) eine lokale
Chromium-Installation angeben:

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/pfad/zum/chromium \
PLAYWRIGHT_CHROMIUM_LIB_PATH=/pfad/zur/lib pnpm test:e2e
```

Integrationstests leeren und nutzen ausschließlich die Testdatenbank und schlagen
fehl, wenn `TEST_DATABASE_URL` fehlt – sie berühren nie die Produktions- oder
Entwicklungsdatenbank.

Beim URL-Import laufen die Extraktor- und Zutaten-Tests gegen lokale
HTML-Fixtures (`tests/fixtures/import/`), die Fetcher-Sicherheitstests gegen
einen eigenen Testserver auf `192.0.3.1` (siehe `docs/IMPORT.md`) – in CI
gibt es keine Zugriffe auf fremde Rezeptseiten.

## Produktion (VPS)

Aufbau (siehe `docker/docker-compose.prod.yml`):

```
Internet → caddy (HTTPS, öffentlich) → web:3000 (intern)
                                     ↘ postgres (intern, Volume `pgdata`)
                                     ↘ migrate (einmaliger Job, gleiches Image wie web)
```

- Nur Caddy hat öffentliche Ports (80/443). PostgreSQL ist nicht erreichbar.
- `web` und `migrate` verwenden dasselbe Multi-Stage-Image (`docker/Dockerfile`,
  Non-Root, Standalone-Output).
- Zertifikate (Caddy) und PostgreSQL-Daten liegen auf persistenten Volumes.
- Healthcheck: `GET /api/health` (ohne vertrauliche Inhalte), Caddy wartet auf
  `web`-Gesundheit.

### Deployment-Ablauf

```bash
# 1. Backup der Datenbank
./scripts/backup.sh

# 2. Image bauen und auf den VPS bringen (oder aus CI: Commit-Tag),
#    danach Ein-Befehl-Deploy mit Healthcheck:
./scripts/deploy.sh <image-tag>     # zieht, migriert, startet, prüft /api/health

# Alternativ manuell:
docker build -f docker/Dockerfile -t registry.example.com/essensplaner:<git-sha> .
docker push registry.example.com/essensplaner:<git-sha>
ssh vps 'cd /opt/essensplaner && APP_IMAGE=registry.example.com/essensplaner:<git-sha> \
  docker compose --env-file /opt/essensplaner/.env -f docker/docker-compose.prod.yml pull && \
  APP_IMAGE=... docker compose ... up -d'

# 3. Migrations-Job läuft automatisch vor web (service_completed_successfully)
# 4. Healthcheck + Smoke-Test
curl -fsS https://domain.tld/api/health
```

Rollback der Anwendung: `APP_IMAGE=<vorheriger-Tag> … docker compose up -d` –
**kein** Ersatz für ein Datenbank-Backup (siehe unten). Ausführliche Schritte:
`docs/DEPLOYMENT.md`.

### Healthcheck

`GET /api/health` liefert `{ "status": "ok" }` ohne sensible Angaben.

## Backup & Restore

- Täglicher `pg_dump` per Cron/systemd-Timer (`scripts/backup.sh`), Aufbewahrung
  7 tägliche + 4 wöchentliche Backups, optional Offsite-Kopie per
  `OFFSITE_TARGET=user@host:/pfad` (rsync/SSH) – Einrichtung siehe
  `docs/DEPLOYMENT.md`.
- Restore-Test: `scripts/restore.sh` in eine separate Testdatenbank – siehe
  `docs/BACKUP-RESTORE.md` (dort auch das durchgeführte Testprotokoll).

## Öffentliche Registrierung deaktivieren

Nach dem Anlegen des eigenen Kontos in `/opt/essensplaner/.env` setzen:

```
REGISTRATION_ENABLED=false
```

Danach `web` neu starten (`docker compose up -d web`). `/register` meldet die
Deaktivierung, die API antwortet mit `403 REGISTRATION_DISABLED`.

## Rezept importieren (URL)

Angemeldete Benutzer können unter `/recipes/import` die URL einer öffentlich
erreichbaren Rezeptseite laden: Der Server ruft die Seite SSRF-sicher ab,
extrahiert JSON-LD/Microdata und zeigt eine bearbeitbare Vorschau mit
Hinweisen an. Erst „Rezept speichern“ legt das Rezept über die bestehende
Rezept-API im eigenen Haushalt ab – ohne Bestätigung wird nichts gespeichert.
Details: [`docs/IMPORT.md`](docs/IMPORT.md).

## Bekannte Einschränkungen

- Import nur über öffentliche HTTP(S)-Seiten mit strukturierten Daten
  (JSON-LD/Microdata); kein Scraping per JavaScript, keine KI-Anbindung,
  keine Login-/Captcha-/Paywall-Umgehung, keine Bildübernahme.
- Keine automatische Zutatenanalyse über das Strukturieren hinaus;
  Portions-Skalierung nur als gespeicherte Standardportionen.
- Kein Wochenplan, keine Einkaufsliste, keine Tags/Favoriten/Suche.
- Haushalt existiert datenseitig (owner/member), aber ohne Einladungs- oder
  Team-Oberfläche; jeder Nutzer besitzt initial genau einen eigenen Haushalt.
- Rate-Limiting ist prozesslokal (eine App-Instanz).
- Kein PWA/Offline, kein Redis/Worker, Playwright dient nur E2E-Tests.
