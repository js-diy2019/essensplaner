#!/usr/bin/env bash
# Manueller Akzeptanztest (M1 + M2 + M3) gegen eine laufende Instanz.
#
#   BASE_URL=https://domain.tld ./scripts/acceptance.sh
#   SMOKE_IMPORT_URL=https://…/rezept.html ./scripts/acceptance.sh   # optional
#
# Prüft ohne Browser: Healthcheck, Anonym-Weiterleitung, Registrierung,
# Login, Rezept-CRUD über die API, M3 (Tags, Suche/Filter, Favoriten,
# Duplikat-409 + allowDuplicateSource), Import-API (401 anonym,
# kontrollierte Ablehnung interner URLs) und – wenn SMOKE_IMPORT_URL
# gesetzt ist – eine vollständige Import-Vorschau OHNE DB-Eintrag.
# Aufräumen am Ende. Exit-Code 0 = alle Checks grün.
set -u

BASE_URL="${BASE_URL:-http://localhost:3000}"
SMOKE_IMPORT_URL="${SMOKE_IMPORT_URL:-}"
PASS=0
FAIL=0

check() {
  local label="$1" expected="$2" actual="$3"
  if [ "$actual" = "$expected" ]; then
    PASS=$((PASS + 1))
    printf '  ok    %s\n' "$label"
  else
    FAIL=$((FAIL + 1))
    printf '  FEHLER %s (erwartet %s, bekam %s)\n' "$label" "$expected" "$actual"
  fi
}

json_field() {
  # Sehr kleiner Extraktor für einfache Strings (ohne jq-Zwang).
  # Aufruf: json_field "<feld>" <<< "$json"
  python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
    for key in sys.argv[1].split("."):
        data = data[key]
    if isinstance(data, bool):
        print("true" if data else "false")
    else:
        print(data if data is not None else "")
except Exception:
    pass
' "$1"
}

echo "Akzeptanztest gegen $BASE_URL"

# --- 1. Healthcheck ---
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/api/health" || echo 000)
check "GET /api/health" 200 "$code"

# --- 2. Anonym: Rezeptübersicht wird umgeleitet ---
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/recipes" || echo 000)
check "anonym /recipes → Weiterleitung" 307 "$code"

# --- 3. Anonym: Import-Preview verweigert (401, kein Fetch) ---
body=$(curl -sS -X POST "$BASE_URL/api/recipes/import/preview" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/rezept"}' || echo '{}')
code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST \
  "$BASE_URL/api/recipes/import/preview" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/rezept"}' || echo 000)
check "anonyme Preview-Import → 401" 401 "$code"

# --- 4. Registrieren (frischer Testaccount) ---
EMAIL="acceptance-$(date +%s)-$RANDOM@example.de"
PASSWORD="geheim123"
code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/register" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" || echo 000)
check "POST /api/register → 201" 201 "$code"

# --- 5. Login (Auth.js credentials inkl. CSRF) ---
# Secure-/HttpOnly-Cookies werden manuell mitgeführt: curl sendet Cookies
# mit Secure-Flag über http-Verbindungen nicht automatisch (bei https-Basis
# identisch zum automatischen Verhalten).
csrf_headers="$(mktemp)"
csrf_json=$(curl -sS -D "$csrf_headers" "$BASE_URL/api/auth/csrf" || echo '{}')
CSRF=$(json_field csrfToken <<<"$csrf_json")
CSRF_COOKIE=$(grep -i '^set-cookie:' "$csrf_headers" | grep -io '[^; ]*authjs\.csrf-token=[^;]*' | head -1)
login_headers="$(mktemp)"
code=$(curl -sS -D "$login_headers" -o /dev/null -w '%{http_code}' \
  -H "Cookie: ${CSRF_COOKIE:-none}" \
  -X POST "$BASE_URL/api/auth/callback/credentials" \
  --data-urlencode "csrfToken=$CSRF" \
  --data-urlencode "email=$EMAIL" \
  --data-urlencode "password=$PASSWORD" \
  --data-urlencode "cookie=true" || echo 000)
rm -f "$csrf_headers"
# Auth.js antwortet bei erfolgreichem Login mit einem Redirect (302)
check "Login (credentials) → 302" 302 "$code"
SESSION_COOKIE=$(grep -i '^set-cookie:' "$login_headers" | grep -io '[^; ]*authjs\.session-token=[^;]*' | head -1)
rm -f "$login_headers"
if [ -n "${SESSION_COOKIE:-}" ]; then
  PASS=$((PASS + 1)); printf '  ok    Session-Cookie erhalten\n'
else
  FAIL=$((FAIL + 1)); printf '  FEHLER Session-Cookie fehlt\n'
fi
session=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" "$BASE_URL/api/auth/session")
session_email=$(json_field user.email <<<"$session")
check "Session enthält E-Mail" "$EMAIL" "$session_email"

# --- 6. Rezept-CRUD ---
RECIPE_JSON='{"title":"Akzeptanz-Testrezept","description":"Skript-Prüfung",
  "defaultServings":2,"servingsLabel":"Portionen","sourceUrl":"","sourceName":"",
  "ingredientLines":[{"quantity":"1","unit":"","ingredientName":"Ei"}],
  "steps":[{"text":"Rühren."}]}'
body=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -X POST "$BASE_URL/api/recipes" \
  -H 'Content-Type: application/json' -d "$RECIPE_JSON" || echo '{}')
RECIPE_ID=$(json_field recipe.id <<<"$body")
if [ -n "$RECIPE_ID" ]; then
  PASS=$((PASS + 1)); printf '  ok    POST /api/recipes → 201 (id=%s)\n' "$RECIPE_ID"
else
  FAIL=$((FAIL + 1)); printf '  FEHLER POST /api/recipes (Antwort: %s)\n' "$body"
fi
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' \
  "$BASE_URL/api/recipes/$RECIPE_ID" || echo 000)
check "GET /api/recipes/{id}" 200 "$code"

# --- 6b. M3: Tags am Rezept (Anzeigeform + Normalisierung) ---
RECIPE_JSON_TAGS="{\"title\":\"Akzeptanz-Tag-Rezept\",\"description\":\"\",
  \"defaultServings\":2,\"servingsLabel\":\"Portionen\",\"sourceUrl\":\"\",\"sourceName\":\"\",
  \"ingredientLines\":[{\"quantity\":\"1\",\"unit\":\"\",\"ingredientName\":\"Ei\"}],
  \"steps\":[{\"text\":\"Rühren.\"}],
  \"tags\":[\"Skript\",\" skript \",\"Veggie\"]}"
body=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -X POST "$BASE_URL/api/recipes" \
  -H 'Content-Type: application/json' -d "$RECIPE_JSON_TAGS" || echo '{}')
TAG_RECIPE_ID=$(json_field recipe.id <<<"$body")
tags_json=$(json_field recipe.tags <<<"$body")
if [ "$tags_json" = "['Skript', 'Veggie']" ] || [ "$tags_json" = '["Skript", "Veggie"]' ]; then
  PASS=$((PASS + 1)); printf '  ok    Tags normalisiert + dedupliziert (%s)\n' "$tags_json"
else
  FAIL=$((FAIL + 1)); printf '  FEHLER Tags (erwartet Skript+Veggie, bekam %s)\n' "$tags_json"
fi

# --- 6c. M3: Suche, Tag-Filter, Favoritenfilter (UND) ---
count=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" "$BASE_URL/api/recipes?q=AKZEPTANZ-tag" | \
  python3 -c 'import json,sys; print(len(json.load(sys.stdin).get("recipes",[])))' 2>/dev/null || echo '?')
check "Suche q=AKZEPTANZ-tag →1 Treffer" 1 "$count"
count=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" "$BASE_URL/api/recipes?tag=SKRIPT" | \
  python3 -c 'import json,sys; print(len(json.load(sys.stdin).get("recipes",[])))' 2>/dev/null || echo '?')
check "Tag-Filter (case-insensitiv normalisiert) →1 Treffer" 1 "$count"
count=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" "$BASE_URL/api/recipes?q=gibtsicherlichnicht" | \
  python3 -c 'import json,sys; print(len(json.load(sys.stdin).get("recipes",[])))' 2>/dev/null || echo '?')
check "Suche ohne Treffer →0" 0 "$count"

# --- 6d. M3: Persönliche Favoriten (idempotent) ---
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' -X PUT \
  "$BASE_URL/api/recipes/$RECIPE_ID/favorite" || echo 000)
check "PUT favorite →200" 200 "$code"
fav=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -X PUT \
  "$BASE_URL/api/recipes/$RECIPE_ID/favorite" | json_field isFavorite)
check "PUT favorite idempotent → isFavorite=true" true "$fav"
count=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" "$BASE_URL/api/recipes?favorite=true" | \
  python3 -c 'import json,sys; print(len(json.load(sys.stdin).get("recipes",[])))' 2>/dev/null || echo '?')
check "Favoritenfilter →1 Treffer" 1 "$count"
fav=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -X DELETE \
  "$BASE_URL/api/recipes/$RECIPE_ID/favorite" | json_field isFavorite)
check "DELETE favorite → isFavorite=false" false "$fav"

# --- 6e. M3: Duplikat-409 mit Kandidaten + allowDuplicateSource ---
DUP_URL='https://example.de/akzeptanz-duplikat'
DUP_A="{\"title\":\"Duplikat A\",\"description\":\"\",\"defaultServings\":2,
  \"servingsLabel\":\"Portionen\",\"sourceUrl\":\"$DUP_URL\",\"sourceName\":\"\",
  \"ingredientLines\":[{\"quantity\":\"1\",\"unit\":\"\",\"ingredientName\":\"Ei\"}],
  \"steps\":[{\"text\":\"Rühren.\"}]}"
body=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -X POST "$BASE_URL/api/recipes" \
  -H 'Content-Type: application/json' -d "$DUP_A" || echo '{}')
DUP_ID_A=$(json_field recipe.id <<<"$body")
if [ -n "$DUP_ID_A" ]; then
  PASS=$((PASS + 1)); printf '  ok    erstes Rezept mit Quelle angelegt\n'
else
  FAIL=$((FAIL + 1)); printf '  FEHLER erstes Duplikat-Rezept (Antwort: %s)\n' "$body"
fi
DUP_B="${DUP_A/Duplikat A/Duplikat B}"
headers=$(mktemp)
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -D "$headers" -o /tmp/acc_dup_body \
  -w '%{http_code}' -X POST "$BASE_URL/api/recipes" \
  -H 'Content-Type: application/json' -d "$DUP_B" || echo 000)
check "zweites POST gleiche Quelle →409" 409 "$code"
dup_code=$(json_field error.code </tmp/acc_dup_body)
check "Fehlercode DUPLICATE_SOURCE" DUPLICATE_SOURCE "$dup_code"
dup_cand=$(python3 -c 'import json; d=json.load(open("/tmp/acc_dup_body")); print(d.get("error",{}).get("candidates",[{}])[0].get("id",""))' 2>/dev/null || echo '')
check "Kandidat enthält die bestehende id" "$DUP_ID_A" "$dup_cand"
rm -f "$headers" /tmp/acc_dup_body
DUP_C="${DUP_B/Duplikat B/Duplikat C},\"allowDuplicateSource\":true"
# allowDuplicateSource als separates Feld ergänzen (JSON-baustein):
DUP_C=$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); d["title"]="Duplikat C"; d["allowDuplicateSource"]=True; print(json.dumps(d))' "$DUP_B")
body=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -X POST "$BASE_URL/api/recipes" \
  -H 'Content-Type: application/json' -d "$DUP_C" || echo '{}')
DUP_ID_C=$(json_field recipe.id <<<"$body")
if [ -n "$DUP_ID_C" ]; then
  PASS=$((PASS + 1)); printf '  ok    allowDuplicateSource: true →201 (Kopie)\n'
else
  FAIL=$((FAIL + 1)); printf '  FEHLER Kopie mit allowDuplicateSource (Antwort: %s)\n' "$body"
fi

# --- 7. Import-Review: interne URL kontrolliert abgelehnt (ohne Netzwerk) ---
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' -X POST \
  "$BASE_URL/api/recipes/import/preview" \
  -H 'Content-Type: application/json' \
  -d '{"url":"http://127.0.0.1/"}' || echo 000)
check "interne URL → 400 (URL_NOT_ALLOWED)" 400 "$code"

# --- 8. Optional: vollständige Vorschau gegen eine kontrollierte Seite ---
if [ -n "$SMOKE_IMPORT_URL" ]; then
  count_before=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" "$BASE_URL/api/recipes" | \
    python3 -c 'import json,sys; print(len(json.load(sys.stdin).get("recipes",[])))' 2>/dev/null || echo '?')
  body=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -X POST "$BASE_URL/api/recipes/import/preview" \
    -H 'Content-Type: application/json' \
    -d "{\"url\":\"$SMOKE_IMPORT_URL\"}" || echo '{}')
  title=$(json_field recipe.title <<<"$body")
  if [ -n "$title" ]; then
    PASS=$((PASS + 1)); printf '  ok    Import-Vorschau (Titel: %s)\n' "$title"
  else
    FAIL=$((FAIL + 1)); printf '  FEHLER Import-Vorschau (Antwort: %s)\n' "$body"
  fi
  count_after=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" "$BASE_URL/api/recipes" | \
    python3 -c 'import json,sys; print(len(json.load(sys.stdin).get("recipes",[])))' 2>/dev/null || echo '?')
  check "Vorschau ohne DB-Eintrag" "$count_before" "$count_after"
fi

# --- 8b. M4: Wochenplan und Einkaufsliste ---
# Anonyme Weiterleitung der Nutzerseiten:
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/meal-plan" || echo 000)
check "anonym /meal-plan → Weiterleitung" 307 "$code"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/shopping-lists" || echo 000)
check "anonym /shopping-lists → Weiterleitung" 307 "$code"

# Mit Session sind beide Seiten erreichbar:
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' \
  "$BASE_URL/meal-plan" || echo 000)
check "GET /meal-plan (Session) → 200" 200 "$code"
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' \
  "$BASE_URL/shopping-lists" || echo 000)
check "GET /shopping-lists (Session) → 200" 200 "$code"

# Plan-Eintrag für heute (läuft über die Session des Skripts):
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' \
  -X POST "$BASE_URL/api/meal-plan-entries" -H 'Content-Type: application/json' \
  -d "{\"recipeId\":\"$RECIPE_ID\",\"date\":\"$(date +%F)\",\"slot\":\"dinner\",\"servings\":\"2\"}" \
  || echo 000)
check "POST /api/meal-plan-entries → 201" 201 "$code"

# Einkaufsliste für die laufende Woche erzeugen:
WEEK_FROM=$(python3 -c "import datetime; t=datetime.date.today(); print(t - datetime.timedelta(days=t.weekday()))")
WEEK_TO=$(python3 -c "import datetime; t=datetime.date.today(); print(t - datetime.timedelta(days=t.weekday()) + datetime.timedelta(days=6))")
list_body=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -X POST "$BASE_URL/api/shopping-lists" \
  -H 'Content-Type: application/json' \
  -d "{\"from\":\"$WEEK_FROM\",\"to\":\"$WEEK_TO\"}" || echo '{}')
LIST_ID=$(json_field list.id <<<"$list_body")
if [ -n "$LIST_ID" ]; then
  PASS=$((PASS + 1)); printf '  ok    POST /api/shopping-lists → 201 (id=%s)\n' "$LIST_ID"
else
  FAIL=$((FAIL + 1)); printf '  FEHLER POST /api/shopping-lists (Antwort: %s)\n' "$list_body"
fi

# Aggregierter Posten mit Kategorie (Rezeptzutat „1 Ei“):
items_json=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" "$BASE_URL/api/shopping-lists/$LIST_ID" || echo '{}')
item_name=$(python3 -c '
import json, sys
data = json.load(sys.stdin)
items = data.get("list", {}).get("items", [])
print(items[0].get("displayName", "") if items else "")
' <<<"$items_json")
check "Einkaufsliste aggregiert die Rezeptzutat" "Ei" "$item_name"
item_cat=$(python3 -c '
import json, sys
data = json.load(sys.stdin)
items = data.get("list", {}).get("items", [])
print(items[0].get("category", "") if items else "")
' <<<"$items_json")
check "Kategorie fest vergeben (Kühl & Käse)" "Kühl & Käse" "$item_cat"

ITEM_ID=$(python3 -c '
import json, sys
data = json.load(sys.stdin)
items = data.get("list", {}).get("items", [])
print(items[0].get("id", "") if items else "")
' <<<"$items_json")

# Abhaken:
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' \
  -X PATCH "$BASE_URL/api/shopping-lists/$LIST_ID/items/$ITEM_ID" \
  -H 'Content-Type: application/json' -d '{"checked":true}' || echo 000)
check "PATCH Item (abhaken) → 200" 200 "$code"
# Detail-Abruf nach dem PATCH (Status im Listen-Array):
items_json2=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" "$BASE_URL/api/shopping-lists/$LIST_ID" || echo '{}')
checked=$(python3 -c '
import json, sys
data = json.load(sys.stdin)
items = data.get("list", {}).get("items", [])
print("true" if items and items[0].get("checked") else "false")
' <<<"$items_json2")
check "Item nach PATCH abgehakt" true "$checked"

# Share-Link: aktiv → öffentlich lesbar, deaktiviert → 404:
share_json=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -X POST \
  "$BASE_URL/api/shopping-lists/$LIST_ID/share" -H 'Content-Type: application/json' \
  -d '{"enabled":true}' || echo '{}')
SHARE_TOKEN=$(json_field shareToken <<<"$share_json")
if [ -n "$SHARE_TOKEN" ] && [ "$SHARE_TOKEN" != "null" ]; then
  PASS=$((PASS + 1)); printf '  ok    Share-Token erzeugt (%s Zeichen)\n' "${#SHARE_TOKEN}"
else
  FAIL=$((FAIL + 1)); printf '  FEHLER Share-Token fehlt (Antwort: %s)\n' "$share_json"
fi
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/api/shared/shopping-lists/$SHARE_TOKEN" || echo 000)
check "geteilte Liste öffentlich lesbar (ohne Session)" 200 "$code"
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' \
  -X POST "$BASE_URL/api/shopping-lists/$LIST_ID/share" -H 'Content-Type: application/json' \
  -d '{"enabled":false}' || echo 000)
check "Share deaktivieren → 200" 200 "$code"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/api/shared/shopping-lists/$SHARE_TOKEN" || echo 000)
check "deaktivierter Share-Token → 404" 404 "$code"

# Validierung: umgekehrter Zeitraum wird abgelehnt:
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' \
  -X POST "$BASE_URL/api/shopping-lists" -H 'Content-Type: application/json' \
  -d "{\"from\":\"$WEEK_TO\",\"to\":\"$WEEK_FROM\"}" || echo 000)
check "Zeitraum von > bis → 422" 422 "$code"

# Session-Regel: ohne Session keine Generierung:
code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/shopping-lists" \
  -H 'Content-Type: application/json' \
  -d "{\"from\":\"$WEEK_FROM\",\"to\":\"$WEEK_TO\"}" || echo 000)
check "anonyme Generierung → 401" 401 "$code"

# --- 8c. M5: PWA, Offline-Grundlagen, Sicherheits-Header ---
M5_TMP="$(mktemp)"
code=$(curl -sS -D "$M5_TMP.h" -o "$M5_TMP" -w '%{http_code}' "$BASE_URL/manifest.webmanifest" || echo 000)
check "M5 Manifest ausgeliefert" 200 "$code"
check "M5 Manifest content-type" "1" "$(grep -ci 'manifest+json' "$M5_TMP.h" || true)"
check "M5 Manifest id=/" "ok" "$(grep -q '"id": "/"' "$M5_TMP" && echo ok || echo fehlt)"
check "M5 Manifest standalone" "ok" "$(grep -q '"display": "standalone"' "$M5_TMP" && echo ok || echo fehlt)"
check "M5 Manifest Theme-Farbe" "ok" "$(grep -q '#d97706' "$M5_TMP" && echo ok || echo fehlt)"
check "M5 Manifest Icon192 lokal" "ok" "$(grep -q 'icon-192.png' "$M5_TMP" && echo ok || echo fehlt)"
check "M5 Manifest Icon512 lokal" "ok" "$(grep -q 'icon-512.png' "$M5_TMP" && echo ok || echo fehlt)"
check "M5 Manifest Maskable-Icon" "ok" "$(grep -q 'icon-maskable-512.png' "$M5_TMP" && echo ok || echo fehlt)"

code=$(curl -sS -o "$M5_TMP" -w '%{http_code}' "$BASE_URL/sw.js" || echo 000)
check "M5 Service Worker ausgeliefert" 200 "$code"
check "M5 SW versioniert" "ok" "$(grep -q 'const VERSION' "$M5_TMP" && echo ok || echo fehlt)"
check "M5 SW cachet Healthcheck nie" "ok" "$(grep -q '/api/health' "$M5_TMP" && echo ok || echo fehlt)"

for icon in icon-192.png icon-512.png icon-maskable-512.png apple-touch-icon.png; do
  code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/$icon" || echo 000)
  check "M5 Icon $icon" 200 "$code"
done

code=$(curl -sS -o "$M5_TMP" -w '%{http_code}' "$BASE_URL/login" || echo 000)
check "M5 Login-Seite" 200 "$code"
check "M5 HTML manifest-Link" "ok" "$(grep -q 'rel="manifest"' "$M5_TMP" && echo ok || echo fehlt)"
check "M5 HTML theme-color" "ok" "$(grep -q 'theme-color' "$M5_TMP" && echo ok || echo fehlt)"

# Sicherheits-Header (M5 Härtung) auf der Login-Seite:
code=$(curl -sS -D "$M5_TMP.h" -o /dev/null "$BASE_URL/login" || echo 000)
check "M5 CSP mit frame-ancestors" "ok" "$(grep -qi "frame-ancestors 'none'" "$M5_TMP.h" && echo ok || echo fehlt)"
check "M5 CSP connect-src self" "ok" "$(grep -qi "connect-src 'self'" "$M5_TMP.h" && echo ok || echo fehlt)"
check "M5 Header nosniff" "ok" "$(grep -qi 'x-content-type-options: nosniff' "$M5_TMP.h" && echo ok || echo fehlt)"
check "M5 Header Referrer-Policy" "ok" "$(grep -qi 'referrer-policy:' "$M5_TMP.h" && echo ok || echo fehlt)"

# CSRF-Origin-Check (schreibende Methoden):
code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/shopping-lists" \
  -H 'Origin: https://evil.example' -H 'Content-Type: application/json' \
  -d "{\"from\":\"$WEEK_FROM\",\"to\":\"$WEEK_TO\"}" || echo 000)
check "M5 fremder Origin → 403" 403 "$code"

# M5 Sync-/Session-Regeln:
code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/shopping-lists/00000000-0000-0000-0000-000000000000/sync" \
  -H 'Content-Type: application/json' -d '{"changes":[]}' || echo 000)
check "M5 Sync anonym → 401" 401 "$code"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/api/auth/me" || echo 000)
check "M5 /api/auth/me anonym → 401" 401 "$code"
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o "$M5_TMP" -w '%{http_code}' "$BASE_URL/api/auth/me" || echo 000)
check "M5 /api/auth/me mit Session → 200" 200 "$code"
check "M5 /api/auth/me liefert userId" "ok" "$(grep -q 'userId' "$M5_TMP" && echo ok || echo fehlt)"

rm -f "$M5_TMP" "$M5_TMP.h"

# --- 9. Aufräumen: Rezepte löschen (Cascade räumt Tags/Favoriten ab) ---
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' -X DELETE \
  "$BASE_URL/api/recipes/$RECIPE_ID" || echo 000)
check "DELETE /api/recipes/{id}" 200 "$code"
for cleanup_id in "$TAG_RECIPE_ID" "$DUP_ID_A" "$DUP_ID_C"; do
  if [ -n "$cleanup_id" ]; then
    curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '' -X DELETE \
      "$BASE_URL/api/recipes/$cleanup_id" || true
  fi
done

echo
if [ "$FAIL" -eq 0 ]; then
  echo "AKZEPTANZ_OK ($PASS Checks)"
  exit 0
fi
echo "AKZEPTANZ_FEHLER: $FAIL von $((PASS + FAIL)) Checks fehlgeschlagen"
exit 1
