#!/usr/bin/env bash
# Manueller Akzeptanztest (M1 + M2) gegen eine laufende Instanz.
#
#   BASE_URL=https://domain.tld ./scripts/acceptance.sh
#   SMOKE_IMPORT_URL=https://…/rezept.html ./scripts/acceptance.sh   # optional
#
# Prüft ohne Browser: Healthcheck, Anonym-Weiterleitung, Registrierung,
# Login, Rezept-CRUD über die API, Import-API (401 anonym, kontrollierte
# Ablehnung interner URLs) und – wenn SMOKE_IMPORT_URL gesetzt ist –
# eine vollständige Import-Vorschau OHNE DB-Eintrag. Aufräumen am Ende.
# Exit-Code 0 = alle Checks grün.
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

# --- 9. Aufräumen: Rezept löschen ---
code=$(curl -sS -H "Cookie: ${SESSION_COOKIE:-none}" -o /dev/null -w '%{http_code}' -X DELETE \
  "$BASE_URL/api/recipes/$RECIPE_ID" || echo 000)
check "DELETE /api/recipes/{id}" 200 "$code"

echo
if [ "$FAIL" -eq 0 ]; then
  echo "AKZEPTANZ_OK ($PASS Checks)"
  exit 0
fi
echo "AKZEPTANZ_FEHLER: $FAIL von $((PASS + FAIL)) Checks fehlgeschlagen"
exit 1
