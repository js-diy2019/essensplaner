# Rezept-Import über URL (M2)

Der Import lädt eine öffentlich erreichbare Rezeptseite, extrahiert strukturierte
Daten und zeigt eine **bearbeitbare Vorschau** an. Erst ein explizites
„Rezept speichern“ legt das Rezept über die bestehende Rezept-API
(`POST /api/recipes`) im eigenen Haushalt ab. **Ohne Bestätigung wird nichts
gespeichert** – bei Fehlern und Teilerfolgen gibt es immer eine sichtbare
Meldung.

```
URL eingeben → SSRF-sicherer Fetch → JSON-LD → Microdata → Adapter
            → Normalisierung → Zutatenparser → Vorschau + Warnungen
            → Bearbeiten im bestehenden RecipeEditor → POST /api/recipes
```

## Strukturierte Formate (Extraktion)

| Reihenfolge | Quelle             | Beschreibung                                            |
| ----------- | ------------------ | ------------------------------------------------------- |
| 1           | **JSON-LD**        | `application/ld+json`, `@type: Recipe` (auch als Array, in `@graph`, verschachtelt über `mainEntity`/`itemListElement`, vollqualifizierte schema.org-URLs, `@type` als Array) |
| 2           | **Microdata**      | Generischer Fallback: erstes `itemtype` mit `schema.org/Recipe`, `itemprop`-Auswertung (auch reine `ol`-Listen) |
| 3           | **Adapter**        | Nur ergänzend, explizit auf Hostnamen beschränkt (siehe unten) |

Grenzen der Extraktion:

- Es wird **immer nur ein Rezept** gewählt (bester Kandidat nach
  Vollständigkeit: Titel, Zutaten, Schritte, Beschreibung, Portionsangabe).
  Felder aus verschiedenen Kandidaten werden **nie gemischt**.
- Ignoriert werden: Bilder, Nährwerte, Bewertungen, Kommentare, Profile,
  Werbung, Navigation.
- Schritte kommen aus Text-Arrays, `HowToStep`, `HowToSection`
  (`itemListElement`, auch `ListItem`) und Fließtext. Die **Reihenfolge bleibt
  erhalten**; leere und doppelte Container-Schritte werden entfernt.
  Fließtext wird **nicht** an Satzpunkten zerlegt.
- Fehlerhaftes JSON-LD bricht den Abruf des gültigen danebenstehenden nicht ab.
- `NO_RECIPE_FOUND` entsteht nur, wenn **insgesamt** keine brauchbaren Daten
  vorliegen.
- Geparst wird ausschließlich serverseitig (Cheerio). **Kein JavaScript** der
  Zielseite wird ausgeführt, es werden keine externen Ressourcen nachgeladen.
  HTML/Entities werden entfernt; fremdes HTML weder gespeichert noch geloggt.

## Zutatenparser

Jede Zutatenzeile bleibt über `rawText` (nur Whitespace normalisiert)
vollständig erhalten und ist jederzeit korrigierbar. Strukturierte Felder
sind **Vorschläge**:

| Eingabe                     | Menge   | Einheit | Name               | Hinweis                       |
| --------------------------- | ------- | ------- | ------------------ | ----------------------------- |
| `200 g Mehl`                | `200`   | `g`     | `Mehl`             |                               |
| `1,5 EL Olivenöl`           | `1.5`   | `EL`    | `Olivenöl`         | Dezimalkomma wird gelesen     |
| `1/2 TL Salz`, `½ TL Salz`  | `0.5`   | `TL`    | `Salz`             | einfache + Unicode-Brüche     |
| `2 Zwiebeln, fein gewürfelt`| `2`     | –       | `Zwiebeln`         | Zubereitung nach Komma        |
| `Salz und Pfeffer`          | –       | –       | `Salz und Pfeffer` | keine erfundenen Werte        |
| `1–2 Tomaten`               | –       | –       | `Tomaten`          | Warnung `INGREDIENT_AMBIGUOUS`, Originaltext bleibt |
| `200 g`                     | `200`   | `g`     | (leer)             | Warnung `INGREDIENT_UNSTRUCTURED` |

Weitere Regeln:

- Kein ungeprüftes `parseFloat`: Trennzeichen und Brüche werden kontrolliert
  ausgewertet; Bereiche und Alternativen (`2-3`, `1–2`, `2 oder 3`) werden
  **nie** als sichere Menge interpretiert.
- Grundlegende DE- und EN-Einheiten (inkl. ausgegeschrieben wie `Esslöffel`);
  **unbekannte Einheiten werden nicht geraten** (`2 Bund Petersilie` →
  Menge `2`, kein Einheitenfeld).
- Es erfolgt **keine** Umrechnung von Einheiten, keine kanonischen Namen,
  keine Kategorien oder Aggregationen.
- Zeilen, die sich nicht strukturieren lassen, bleiben unstrukturiert
  (`rawText`) und bearbeitbar.
- Beim Speichern gilt zusätzlich die M1-Validierung der Rezept-API
  (Pflichtfelder, Längen, Zahlformate).

## Portionsangaben (`recipeYield`)

Erkannt werden eindeutige Formen: `4`, `4 Portionen`, `für 4 Personen`,
`4 servings`, `12 Stück` (Label „Stück“), `ca. 6 Portionen`, `2,5 Portionen`.
Bereiche (`4-6 Portionen`), unklare Formen (`eine Blech voller`) und
fehlende Angaben erzeugen **keine erfundene Zahl**, sondern eine leere
Eingabe plus Warnung (`SERVINGS_UNRECOGNIZED` bzw. `SERVINGS_MISSING`);
vor dem Speichern muss ein gültiger Wert stehen.

## Umgebungsvariablen (Fetch & Rate-Limit)

| Variable                  | Standard | Bedeutung                                          |
| ------------------------- | -------- | -------------------------------------------------- |
| `IMPORT_FETCH_TIMEOUT_MS` | `10000`  | Gesamt-Timeout je Import (Redirects inklusive)     |
| `IMPORT_MAX_BYTES`        | `2097152`| Max. Antwortgröße (2 MiB), Abbruch beim Überschreiten |
| `IMPORT_MAX_REDIRECTS`    | `3`      | Max. Weiterleitungen; jedes Ziel wird neu geprüft  |
| `IMPORT_RATE_LIMIT`       | `10`     | Importversuche je Benutzer und 60 Sekunden         |
| `IMPORT_HOST_RATE_LIMIT`  | `30`     | Anfragen je Ziel-Host und 600 Sekunden             |
| `IMPORT_MAX_CONCURRENT`   | `4`      | Gleichzeitige Importe pro Prozess                  |
| `IMPORT_ALLOW_PRIVATE_HOSTS` | –     | **Nur Tests:** `true` erlaubt interne Ziele (SSRF-Schutz dann deaktiviert!) |

Rate-Limits und die Gleichzeitigkeitssperre sind **prozesslokal** (eine
App-Instanz, ohne Redis/Worker – wie im M1-Rate-Limit). Nach Erreichen der
Grenze antwortet die API mit `429 RATE_LIMITED` inkl. Wartezeit-Hinweis.

## Fehlercodes der Preview-API

`POST /api/recipes/import/preview` · `{ "url": "…" }` · nur angemeldet

| Code                       | HTTP | Bedeutung                                   |
| -------------------------- | ---- | ------------------------------------------- |
| `UNAUTHENTICATED`          | 401  | Nicht angemeldet                            |
| `VALIDATION_ERROR`         | 422  | Eingaben ungültig (`fields` enthält Details)|
| `INVALID_URL`              | 400  | Keine gültige HTTP(S)-URL                   |
| `URL_NOT_ALLOWED`          | 400  | Protokoll, Zugangsdaten, interne/private Adresse oder Auflösung darauf |
| `FETCH_TIMEOUT`            | 504  | Zeitlimit überschritten                     |
| `FETCH_TOO_LARGE`          | 413  | Antwort größer als `IMPORT_MAX_BYTES`       |
| `UNSUPPORTED_CONTENT_TYPE` | 415  | Kein `text/html`/`application/xhtml+xml`    |
| `FETCH_FAILED`             | 502  | Netzwerk-/HTTP-Fehler, zu viele Redirects   |
| `NO_RECIPE_FOUND`          | 422  | Seite ohne brauchbare Rezeptdaten           |
| `RATE_LIMITED`             | 429  | Benutzer-/Host- oder Parallel-Limit erreicht|
| `INTERNAL_ERROR`           | 500  | Unerwarteter Fehler (ohne Detailangaben)    |

Es kommen nie Stacktraces, fremdes HTML oder Verbindungsdaten in die
Client-Antwort oder in produktive Logs.

## Warnungen in der Vorschau

Warnungen sind anzeigbar, aber **nicht blockierend**:
`MISSING_TITLE`, `MISSING_INGREDIENTS`, `MISSING_STEPS`, `SERVINGS_MISSING`,
`SERVINGS_UNRECOGNIZED`, `INGREDIENT_AMBIGUOUS`, `INGREDIENT_UNSTRUCTURED`
(optional mit Feldzuordnung, z. B. `ingredientLines.3`).

## Website-Adapter (ergänzend)

Adapter fangen spezielle Seiten ab, wenn JSON-LD/Microdata nicht reichen.
Sie sind **keine Voraussetzung** für den Betrieb – ein bestimmtes Portal ist
nicht Teil des M2-Abschlusses.

```ts
// src/server/import/extractors/adapters/index.ts
import type { RecipeAdapter } from "./index";

export const exampleAdapter: RecipeAdapter = {
  name: "example-com",
  // Exakte Hostnamen-Gleichheit (kleingeschrieben), keine Wildcards:
  matches: (hostname) => hostname === "www.example.com",
  extract: ($, url) => ({
    title: $("h1").first().text().trim() || null,
    // … description, yield, ingredients[], steps[]
  }),
};
// In der Registry registrieren:
// const adapters: RecipeAdapter[] = [exampleAdapter];
```

Jeder Adapter muss mit einer **lokalen HTML-Fixture** unter
`tests/fixtures/import/` getestet werden (keine Live-Aufrufe in Tests/CI).

## Sicherheitsannahmen (SSRF)

- Erlaubt sind nur `http:`/`https:`; URL-Zugangsdaten (`user:pass@`) werden
  abgelehnt.
- Nur öffentliche Ziele: Loopback, private IPv4/IPv6, Link-Local,
  Multicast, reservierte Bereiche, CGNAT, dokumentierte Sonderbereiche
  (`192.0.2.0/24`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`,
  IPv6-Documentation `2001:db8::/32`, ULA, Site-Local, IPv4-mapped etc.)
  und Metadaten-Hostnamen (`metadata.google.internal`) werden abgelehnt.
- Der verwendete Hostname wird **für die tatsächlich genutzte Verbindung**
  aufgelöst und jede Zieladresse geprüft (DNS-Rebinding-sicher, kein
  losgelöstes Vorabprüfen); in der Auflösung darf **keine** interne Adresse
  stehen.
- Redirects werden manuell verfolgt (max. `IMPORT_MAX_REDIRECTS`); jedes
  Ziel wird vollständig neu geprüft (auch Protokollwechsel).
- Gesamt-Timeout ~10 s, Stream-Limit mit Abbruch; `Content-Length` wird
  zusätzlich geprüft, aber **nicht allein** vertraut.
- Es werden **keine eigenen Cookies oder Authentifizierungsheader** an die
  Zielseite gesendet (nur `User-Agent: EssensplanerImport/1.0` und
  `Accept: text/html,…`).
- Cheerio parst serverseitig; kein JS-Ausführung, kein Nachladen externer
  Ressourcen.

## Duplikaterkennung (M3)

Beim Speichern (sowie lesend in der Vorschau) vergleicht der Server die
**kanonische Quell-URL**:

* `http`/`https` werden akzeptiert (andere Schemata nie als Treffer),
  Host wird kleingeschrieben, Standardports (`:80`/`:443`) fallen weg,
  das Fragment entfällt, Trailing-Slash am Pfad wird normalisiert.
* Tracking-Parameter (`utm_*`, `fbclid`, `gclid`) werden entfernt; alle
  übrigen Query-Parameter bleiben **in ihrer Originalreihenfolge** erhalten.
* Gilt: gleiche kanonische URL = Duplikat; der Titel allein zählt nicht;
  Rezepte ohne Quell-URL sind nie betroffen. Es werden **nie** bestehende
  Rezepte aktualisiert oder überschrieben.

**API.** `POST /api/recipes` antwortet bei Treffer mit `409` und

```json
{ "error": { "code": "DUPLICATE_SOURCE", "message": "…",
             "candidates": [{ "id": "…", "title": "…", "sourceUrl": "…" }] } }
```

zusätzlich einem `Location`-Header auf den ersten Kandidaten. Erst der
erneute Versuch mit `"allowDuplicateSource": true` im Körper speichert die
Kopie – das Flag gilt nur für diese eine Anfrage und wird nie persistiert.

**UI.** Die Vorschau zeigt einen lesenden Hinweis („Möglicherweise bereits
vorhanden“) mit „Vorhandenes Rezept öffnen“; Bearbeiten bleibt möglich.
Beim Speichern öffnet ein Dialog die drei Aktionen „Vorhandenes Rezept
öffnen“, „Trotzdem als Kopie speichern“ und „Abbrechen“.

**Prüfung.** `tests/unit/duplicate.test.ts` (Kanonisierung) und
`tests/integration/import-duplicates.test.ts` (Vorschau-Kandidaten,
`409`, Flag, Haushaltsgrenzen); E2E in `tests/e2e/m3-flow.spec.ts`.

## Tests

- Extraktor-, Zutaten-, Normalisierungs- und Service-Tests arbeiten mit
  **lokalen Fixtures** (`tests/fixtures/import/*.html`) – keine
  Drittanbieter, kein Netzwerk.
- Fetcher-Sicherheitstests starten einen **eigenen Testserver** auf
  `192.0.3.1` (TEST-NET-3, öffentliche Adresse auf loopback), damit die
  Produktiv-Policy greift; die IP wird vom Test bei Bedarf mit
  passwortlosem `sudo` eingerichtet (in CI vorhanden). Ohne `sudo`/IP
  werden diese Fälle übersprungen.
- End-to-End (`tests/e2e/import-flow.spec.ts`): kompletter Ablauf
  URL → Vorschau → korrigieren → speichern → Detail sowie
  Fehler- und Anonym-Fall; die Testseite läuft lokal mit.

## Live-Verfügbarkeit

Der Import hängt nicht von der Erreichbarkeit eines bestimmten Portals ab
(exemplarische Testseiten genügen; Adapter sind optional). Für den
Produktivbetrieb gilt: die Zielseiten müssen öffentlich erreichbar sein;
Änderungen fremder Websites können Extraktion oder Warnungen beeinflussen –
deshalb bleiben Vorschau, Bearbeitung und explizite Bestätigung verpflichtend.
