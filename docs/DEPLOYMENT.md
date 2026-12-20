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

## 9. PWA & Service Worker (M5)

- **Manifest:** `public/manifest.webmanifest` (id `essensplaner`,
  start_url/scope `/`, display `standalone`, theme `#d97706`). Icons
  liegen lokal (`public/icon-192/512`, `icon-maskable-512`,
  `apple-touch-icon`), erzeugt mit `scripts/generate-pwa-icons.py`
  (Pillow) – keine externen Icon-CDNs.
- **Service Worker** (`public/sw.js`, `VERSION` z. B. `"v1"`):
  | Anfrage | Strategie |
  | --- | --- |
  | App-Shell (Icons, Manifest) | beim Install vorgeladen (pre-cache) |
  | Navigations | network-first, Cache-Fallback, offline-Seite „Keine Verbindung" |
  | Statische Assets | cache-first (lange Lebensdauer) |
  | Shopping-API GET | network-first mit Cache-Fallback (letzte Liste, Limit6) |
  | `/api/health`, `/api/auth*`, `/api/recipes/import*`, Nicht-GET, fremde Origins | **nie gecacht** |
  | Cache-Limits | shell20 / api6 / runtime40 Einträge, alte Versionen beim Activate |
- **Updates:** `VERSION` erhöhen → der Browser erkennt die neue SW und
  die App zeigt „Neue Version verfügbar – neu laden?" (ohne Modal).
  Nach dem Bestätigen werden alte Caches verworfen.
- **Registrierung** nur unter https/localhost (`sw-register.tsx`);
  Installationshinweis erscheint nach `beforeinstallprompt` einmalig
  (localStorage-Flag `pwa-install-dismissed`).

## 10. Offline-Sync & Konflikte (M5)

- **Queue:** jede lokale Änderung landet in IndexedDB
  (`essensplaner-offline`, Tabelle `changes`) mit `clientChangeId`
  (Idempotenz), `localTimestamp` und erwartetem Serverzeitstempel.
  Reihenfolge: FIFO über die Auto-Increment-ID.
- **Versand:** `POST /api/shopping-lists/[id]/sync` (max.200 Einträge,
  Zod pro Eintrag), automatisch bei „online", alle30s und manuell über
  „Erneut synchronisieren". Backoff exponentiell2s →30s (±20 % Jitter);
  fehlgeschlagene Einträge bleiben pending (nie still gelöscht).
- **Konfliktregeln** (gleiche reine Funktion auf Client und Server,
  `src/lib/offline/sync.ts`):
  | Serverwert = Wunschwert | Server seit `expected` geändert? | Ergebnis |
  | --- | --- | --- |
  | ja | egal | merged (kein Widerspruch) |
  | nein | nein | applied (lokal gewinnt) |
  | nein | ja | **conflict** – Server gewinnt, Serverzustand geht zurück |
  Konflikte werden in der Statuszeile gezählt („N Konflikt(e):
  Serverstand übernommen") – es gibt keine stillen Verluste.
- **Einzel-PATCH:** `PATCH …/items/[id]` mit optionalem
  `expectedUpdatedAt` liefert bei Widerspruch `409` inklusive
  `serverItem`; identische Zustände sind idempotent (`200`).
- **Ergebnis-Entscheidung Batch:** TEILRESULTAT pro Eintrag
  (`applied | conflict | rejected`) in Eingangsreihenfolge; ungültige
  Bodies werden komplett mit `422` abgelehnt (nichts angewandt).

## 11. Speicher, Logout & Kontowechsel (M5)

- Nur die **aktuell geöffnete Liste** wird dauerhaft offline
  gesichert; ältere Listen werden beim Wechsel verworfen – Ausnahme:
  offene Änderungen bleiben bis zum Sync erhalten.
- **Obergrenzen (dokumentiert):**500 Einträge je Liste,200
  Queue-Änderungen; bei Überlauf werden nur bereits verarbeitete
  Einträge verworfen, offene nie.
- **Logout** löscht alle Tabellen und fordert den Service Worker zum
  Caches-Lösen auf (`CLEAR_CACHES`). **Kontowechsel** erkennt die
  gespeicherte `userId` (`GET /api/auth/me`) und verwirft fremde Daten.
- Sessiontokens/CSRF stehen nur in httpOnly-Cookies; IndexedDB und
  Caches enthalten ausschließlich Listendaten.

## 12. Härtung: Header, CSRF, Rate Limits (M5)

- **Header** (Next-Proxy für alle Antworten, zusätzlich Caddy):
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: strict-origin-when-cross-origin`, HSTS
  (`max-age=31536000; includeSubDomains`), Permissions-Policy und eine
  kontrollierte CSP inkl. `connect-src 'self'` (Verbindungen nur zur
  eigenen Domain) und `frame-ancestors 'none'`.
- **CSRF:** SameSite-Cookies der Auth.js plus Origin-Check für
  schreibende API-Methoden (POST/PUT/PATCH/DELETE unter `/api`, ohne
  `/api/auth`): abweichender Origin → `403`. Requests ohne Origin
  (Curl, serverintern) sind davon nicht betroffen.
- **Rate Limits** (Prozess-Limiter, Umgebung über `.env`):
  | Bereich | Variable (Standard) |
  | --- | --- |
  | Login | `LOGIN_RATE_LIMIT` (10/min je IP) |
  | Registrierung | `REGISTER_RATE_LIMIT` (5/min) |
  | Rezept-CRUD | `RECIPE_RATE_LIMIT` (30/min) |
  | Rezept-Import | `IMPORT_RATE_LIMIT`, `IMPORT_HOST_RATE_LIMIT` |
  | Listenerzeugung | `SHOPPING_LIST_RATE_LIMIT` (20/min) |
  | Item-PATCH | `SHOPPING_ITEM_RATE_LIMIT` (60/min) |
  | Sync-Batch | `SYNC_RATE_LIMIT` (30/min), `SYNC_IP_RATE_LIMIT` (60/min) |
  Überschreitung: `429` mit `Retry-After`.
- **Körpergrößen:** API-Body global max.1MB (`bodyParser.sizeLimit`),
  Sync zusätzlich auf200 Einträge begrenzt.
- **DEBUG aus:** kein Quelltext-Mapping im Produktivbuild
  (`productionBrowserSourceMaps: false`), keine Debug-Indikatoren,
  Fehlerseiten ohne Stacktraces, Logs nie mit Passwörtern/Tokens/
  Cookies/Connection-Strings/fremdem HTML.
- **CI-Security-Lint:** Secret-Scan (AWS/GitHub/Slack/Key-Muster) und
  `pnpm audit --audit-level=critical` – kritische Lücken brechen die
  Pipeline ab. Aktueller Stand:0 kritisch,4 moderate (dokumentiert).

## 13. Monitoring, Logrotation, Ressourcen (M5)

- **Healthcheck:** `GET /api/health` prüft App und DB-Verbindung ohne
  Credentials (Compose-Healthcheck `wget`-Methode); Caddy hängt am
  Healthcheck von `web`.
- **Uptime-Monitoring:** externe Wächter auf `https://<domain>/api/health`
  (z. B. Uptime-Kuma, healthchecks.io – Zugangsdaten nie im Repo).
  Alarm bei3 aufeinanderfolgenden Fehlern.
- **Logrotation:** Compose `logging` json-file `max-size10m`,
  `max-file3` für web/postgres/caddy (siehe `docker-compose.prod.yml`).
- **Ressourcenlimits:** web/postgres1GB, caddy512MB Speicherlimit.
- **Rollback** einmal durchgespielt: `deploy.sh` mit altem Tag
  (Abschnitt5); nach Rollback Caches invalidieren, falls die SW-Version
  betroffen war.

## 14. Backup & Restore (M5)

- **Täglicher Dump** (`scripts/backup.sh`, cron/systemd-timer):
  Rotation7 täglich +4 wöchentlich; `OFFSITE_TARGET` spiegelt mindestens
  **eine Kopie außerhalb der VPS** (rsync-over-ssh, Rechte `600`).
- **Restore-Test monatlich + einmal manuell:**
  `BACKUP_DIR=… ./scripts/restore-test.sh` – fünf Schritte: Dump prüfen,
  Test-DB anlegen, Restore, Integrität (Tabellen, Migrationen, Waisen),
  Test-DB entfernen. Ergebnis protokollieren.
- **Wiederherstellungsfall „Datenbank heute14 Uhr":** passenden
  Wochentags-/Stundendump wählen (`DUMP_FILE=… ./scripts/restore.sh`),
  danach **Reihenfolge:1) DB wiederherstellen,2) App neu starten
  (Migrationsjob),3) Service-Worker-Caches invalidieren** (Version des
  SW erhöhen oder Nutzer bitten, die App neu zu laden).

## 15. Incident-Runbook (M5)

| Symptom | Sofortmaßnahme |
| --- | --- |
| **App down** | `docker compose ps` → `logs -f web` → `deploy.sh` mit letztem guten Tag; Healthcheck beobachten |
| **DB down** | `logs -f postgres`, `pg_isready`, Volume/Disk prüfen (`df -h`); bei Corruption: Restore aus Dump (Abschnitt14), danach App neu starten |
| **Fehlerhafte Migration** | App anhalten, `scripts/migrate.mjs` gegen Test-DB mit demselben Dump prüfen; Rollback auf vorheriges Image + ggf. `down`-Migration; Backup VOR jeder Migration (Abschnitt7) |
| **Cache-Probleme (falsche/alte Inhalte)** | SW-Version in `public/sw.js` erhöhen und deployen – die App zeigt den Update-Hinweis und verwirft alte Caches; bei Bedarf Nutzer „App-Daten löschen" |
| **Unbekannter Fall** | Logs sichern (ohne Secrets), Zeitpunkt + betroffene Route notieren, Backup-Stand prüfen, Eskalation: erst reproduzieren, dann ändern – nie ohne Dump im Datenbestand |

## 16. Produktions-Deployment in7 Schritten (M5)

1. **Backup:** `./scripts/backup.sh` (oder prüfen, dass das Tages-Backup
   frisch ist).
2. **Version bauen:** Commit taggen, CI baut das Image (GHCR) bzw.
   `docker build` lokal.
3. **Umgebung prüfen:** `.env` (APP_URL, AUTH_SECRET, DATABASE_URL,
   Limits) – nie im Repository.
4. **Migration:** läuft als `migrate`-Job automatisch vor `web`
   (`service_completed_successfully`).
5. **Deploy:** `APP_IMAGE=… ./scripts/deploy.sh` (Ein-Befehl mit
   Healthcheck).
6. **Smoke:** `/api/health`, Login, Einkaufsliste erzeugen, PWA-Dateien
   (`/manifest.webmanifest`, `/sw.js`, Icons) liefern `200`.
7. **Absichern:** Offsite-Backup aktualisiert, Restore-Test fällig?
   notieren.

**Status:** M5 code complete; die **Produktionsabnahme auf dem VPS
bleibt offen**, solange kein VPS-Zugang vorliegt (Rollback-Übung und
monatlicher Restore-Test werden dort ausgeführt).

## 17. Performance- & A11y-Budget (M5)

**Performance-Budget** (bei jedem Release prüfen, `pnpm build` +
Browser-DevTools):

| Kennzahl | Budget | Messung |
| --- | --- | --- |
| App-Shell (SSR-HTML) | <500KB komprimiert, TTFB <500ms | `curl -w` gegen `/login` |
| JS-Bundle (First Load) | <300KB gzip | `next build`-Output, DevTools Network |
| Service Worker | <10KB, Shell-Cache ≤20 Einträge | `wc -c public/sw.js`, DevTools Cache |
| API-Cache-Bestand | ≤6 Listen-Antworten, ≤40 Runtime-Einträge | SW-Limits (Abschnitt9) |
| Offline-Latenz Einkaufsliste | sofort (IndexedDB, kein Netz) | Lighthouse „Offline"-Modus |

**A11y-Check der Hauptabläufe** (je Release manuell, Stichprobe):

- [ ] Login, Rezept anlegen, Wochenplan, Einkaufsliste komplett per
      **Tastatur** bedienbar (Tab-Reihenfolge, Enter/Leertaste).
- [ ] Sichtbarer **Fokus** (amber Ring) auf allen interaktiven
      Elementen, kein Fokus-Verlust in Dialogen.
- [ ] Alle Eingaben haben **Labels** (Rezept-Editor, Import, Formulare);
      Checkboxen tragen beschreibende Namen („… abhaken",
      `aria-label`), Fortschritt als Text („x von y erledigt").
- [ ] **Kontraste** der Standard-Paletten (neutral/amber auf weiß) ≥
     4,5:1 für Text; Statusfarben nie allein (Text zusätzlich).
- [ ] Statuszeile und Meldungen sind `aria-live`-bereich (Sync-Status)
      und ohne Modal lesbar.
