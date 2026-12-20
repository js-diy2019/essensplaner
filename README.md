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
| `pnpm db:backfill` | Kanonische Quell-URLs bestehender Rezepte setzen (idempotent, `--dry-run` möglich) |
| `./scripts/backup.sh`   | Täglicher Dump + Rotation (7 täglich / 4 wöchentlich) |
| `./scripts/restore.sh`  | Dump in eine Zieldatenbank wiederherstellen       |
| `./scripts/restore-test.sh` | Monatlicher Restore-Test (5 Schritte, Test-DB) |
| `./scripts/generate-pwa-icons.py` | PWA-Icons aus dem App-Motiv erzeugen (Pillow) |
| `./scripts/deploy.sh`   | Ein-Befehl-Deploy auf dem VPS (mit Healthcheck)   |

## Portionsrechnung, Tags & Favoriten (M3)

**Portionen (Detailansicht).** Über das Zahlenfeld, die Plus/Minus-Schalter,
die Schnellfaktoren (½×/1×/2×) oder „Original“ wird die Menge sofort neu
berechnet – reine Anzeige im Browser, **kein** Speichern, nach dem Neuladen
gilt wieder der gespeicherte Standard. Es gilt:

- Faktor = Zielmenge ÷ Standardmenge; nur Zutatenzeilen mit einer
  eindeutig erkannten Menge werden skaliert.
- Bereiche und Alternativen („1–2 Tomaten“), Zeilen ohne Menge, die
  Zutatenbeschreibung, der Titel, die Zutatenliste als Text, alle
  Zubereitungsschritte sowie Garzeiten und Temperaturen bleiben **unverändert**
  (Hinweis steht auch in der Oberfläche unter den Zutaten).
- Zahlen werden als echte Werte gerechnet (decimal.js), ohne Zwischenrundung.
  Angezeigt werden höchstens drei Nachkommastellen; überzählige Nullen
  entfallen. Ist eine Rundung nötig, steht ein „ca.“ davor – es gibt nie
  „0“ als irreführende Anzeige.
- Es wird **nur** zwischen Gramm↔Kilogramm und Milliliter↔Liter umgerechnet,
  und erst ab 1.000 Einheiten. Keine Umrechnung zwischen Masse und Volumen
  (kein EL/TL/„Dichte“/Cups), keine intelligente Rundung von Eiern oder
  Dosen, keine Skalierung von Bereichen.
- Beispiel: 250 g bei4 Portionen →8 Portionen =500 g → nach „Original“
  wieder250 g.

**Tags.** Optional bis zu20 Tags pro Rezept, je maximal40 Zeichen, ohne
Steuerzeichen. Verglichen wird nach Trimmen und Kleinschreibung („Vegan“ =
„vegan“ = „ vegan “); die Anzeigeform des Haushalts-Tags bleibt erhalten.
Tags sind haushaltsbezogen, werden innerhalb der Rezepttransaktion angelegt
und bestehen auch weiter, wenn kein Rezept sie mehr nutzt (kein
Aufräum-Job).

**Suche & Filter (Übersicht).** `?q=` sucht case-insensitiv über Titel,
Beschreibung und Zutatennamen (auch Umlauten), `?tag=` filtert exakt nach
normalisiertem Tag, `?favorite=true` nur auf eigene Favoriten – alles
UND-verknüpft; leere Filter werden ignoriert. Reihenfolge bleibt „zuletzt
geändert“ absteigend.

**Favoriten.** Persönlich je Benutzer (nicht im Haushalt geteilt),
gesetzt über den Stern-Button bzw. `PUT/DELETE /api/recipes/{id}/favorite`
(idempotent, `{isFavorite}`).

**Duplikate beim Import.** Beim Speichern wird die kanonische Quell-URL
geprüft (Tracking-Parameter wie `utm_*`/`fbclid`/`gclid` und Fragmente
entfernen, Standardports/Trailing-Slash normalisieren, andere Parameter der
Reihenfolge nach behalten; Titel allein zählt nicht). Existiert die Quelle
bereits, antwortet die API mit `409 DUPLICATE_SOURCE` samt Kandidaten; die
UI bietet „Vorhandenes Rezept öffnen“, „Trotzdem als Kopie speichern“ (das
Flag `allowDuplicateSource: true` gilt nur für diese Anfrage) und
„Abbrechen“. Rezepte ohne Quell-URL sind nie betroffen.

## Wochenplan & Einkaufsliste (M4)

- **`/meal-plan`** – Wochenraster (Montag bis Sonntag, „heute“ browser-
  lokal) zum Planen von Rezepten pro Tag und Zeitfenster (Frühstück,
  Mittagessen, Abendessen, Übriges) mit Portionen pro Eintrag; die
  Option „Reste – nicht erneut einkaufen“ markiert Einträge, die keine
  Einkaufsbedarfe erzeugen (`includeInShopping`).
- **`/shopping-lists`** – Einkaufsliste aus einem Zeitraum (höchstens
  62 Tage) erzeugen: strukturierte Zutaten werden exakt über Decimal
  skaliert, mit demselben Aggregationsschlüssel über Einträge hinweg
  summiert und in zwölf feste Supermarkt-Kategorien geordnet
  (`src/lib/shopping/categories.ts`, Fallback „Sonstiges“);
  unstrukturierte Zutaten bleiben unangetastet. Dazu: abhaken (mit
  Zeitstempel), Kategorie korrigieren, manuelle Posten hinzufügen,
  „Neu berechnen“ (erst nach Bestätigung: generierte Posten und Häkchen
  werden ersetzt, manuelle Posten bleiben) und die Herkunft pro Posten.
- **Snapshots bleiben stabil** – Rezept- oder Planänderungen wirken nicht
  auf bereits erzeugte Listen, erst „Neu berechnen“ berechnet neu.
- **Share & Textexport** – Share-Link öffnet
  `/shopping-lists/shared/<token>` als öffentliche Nur-Leseansicht ohne
  Session (Token umschaltbar, Deaktivierung löscht den Zugang); dazu
  Textexport der Liste (Kopieren oder `.txt`-Download).
- **API** – `/api/meal-plan`, `/api/meal-plan-entries[/{id}]`,
  `/api/shopping-lists[/{id}]` mit `regenerate`, `items[/{id}]` und
  `share` sowie öffentlich `/api/shared/shopping-lists/{token}`.

## Offline & PWA (M5)

Die App ist als Progressive Web App installierbar und funktioniert
teilweise offline.

- **Installierbar:** `manifest.webmanifest` (App-Name, Amber-Farben,
  lokal erzeugte Icons über `scripts/generate-pwa-icons.py`), Service
  Worker registriert sich nur unter https/localhost. Nach dem ersten
  Besuch erscheint ein dezenter Installationshinweis (einmalig merkbar).
- **Was offline funktioniert:** ausschließlich die **Einkaufsliste** –
  lesen, abhaken/aufheben, manuelle Einträge (anlegen, ändern, löschen),
  Fortschritt und Textexport (Datei-Download). Rezepte, Wochenplan,
  Generieren und Kategorie-/Import-Aktionen sind offline deaktiviert
  (mit Titel-Hinweis) bzw. melden einen verständlichen Fehler.
- **Speicher:** nur die aktuell geöffnete Liste liegt in IndexedDB
  (Dexie, `essensplaner-offline`), Obergrenze500 Einträge und200
  Queue-Änderungen. Beim Abmelden werden alle lokalen Daten und die
  Service-Worker-Caches gelöscht; ein Kontowechsel verwirft fremde
  Daten automatisch. Sessiontokens stehen ausschließlich in httpOnly-
  Cookies – nie in IndexedDB oder Cache.
- **Synchronisation:** Änderungen laufen über eine Änderungsqueue
  (FIFO, exponentieller Backoff2s–30s) an `POST
  /api/shopping-lists/[id]/sync`. Die Statuszeile zeigt
  „Synchronisiert / N ausstehend / Offline" mit Knopf „Erneut
  synchronisieren". Bei echten Widersprüchen gewinnt der Server; der
  Konflikt wird in der Statuszeile sichtbar gemacht (kein stiller
  Verlust). Details: `docs/DEPLOYMENT.md` (Sync & Konflikte).
- **Tests:** Unit (Service-Worker-Strategien, Queue, Backoff,
  Konfliktregeln, IndexedDB-Szenarien) und E2E-Suite
  `tests/e2e/m5-offline.spec.ts` (8 Szenarien, nur CI).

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
- Wochenplan und Einkaufsliste planen nur die laufende Auswahl – es
  gibt keine automatische Wiederholungsplanung und keine Kalender-
  synchronisation.
- Haushalt existiert datenseitig (owner/member), aber ohne Einladungs- oder
  Team-Oberfläche; jeder Nutzer besitzt initial genau einen eigenen Haushalt.
- Rate-Limiting ist prozesslokal (eine App-Instanz).
- Kein PWA/Offline, kein Redis/Worker, Playwright dient nur E2E-Tests.
