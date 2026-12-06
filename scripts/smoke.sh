#!/usr/bin/env bash
# SehatKosh end-to-end consent/audit smoke test (curl + jq).
# Usage: BASE_URL=http://localhost:8000 scripts/smoke.sh
# Falls back to python3 for JSON parsing when jq is not installed.
set -uo pipefail

BASE_URL="${BASE_URL:-http://localhost:8000}"
API="$BASE_URL/api/v1"
PASS=0
FAIL=0
BODY=""
CODE=""

ok()   { PASS=$((PASS + 1)); echo "PASS  $*"; }
bad()  { FAIL=$((FAIL + 1)); echo "FAIL  $*"; }
die()  { bad "$*"; summary; exit 1; }
summary() { echo "----"; echo "smoke: $PASS passed, $FAIL failed"; }

# json_get '<jq filter>' — reads JSON on stdin. Python fallback supports the
# filters used in this script only.
json_get() {
  if command -v jq >/dev/null 2>&1; then
    jq -r "$1"
  else
    python3 -I -c '
import json, sys
f, d = sys.argv[1], json.load(sys.stdin)
if f.startswith(".[] | select(.role == "):
    role = f.split("\"")[1]
    print(next((p["id"] for p in d if p.get("role") == role), ""))
elif f == "[.[].action_type] | join(\" \")":
    print(" ".join(r["action_type"] for r in d))
elif f.startswith("."):
    v = d.get(f[1:]) if isinstance(d, dict) else None
    print("" if v is None else v)
' "$1"
  fi
}

# req METHOD PATH [JSON] [header...]  -> sets CODE and BODY
req() {
  local method="$1" path="$2" data="${3:-}"
  shift 3 2>/dev/null || shift $#
  local args=(-s -m 15 -X "$method" -H "Content-Type: application/json" -w $'\n%{http_code}')
  for h in "$@"; do args+=(-H "$h"); done
  [ -n "$data" ] && args+=(--data "$data")
  local out
  out="$(curl "${args[@]}" "$API$path")"
  CODE="${out##*$'\n'}"
  BODY="${out%$'\n'*}"
}

expect() { # expect "<label>" code1 [code2...]
  local label="$1"; shift
  for c in "$@"; do [ "$CODE" = "$c" ] && { ok "$label ($CODE)"; return 0; }; done
  bad "$label (got $CODE, want $*) body=${BODY:0:200}"
  return 1
}

# 0. health
req GET /health ""
expect "health" 200 || die "backend not reachable at $BASE_URL"

# 1. profile picker
req GET /profiles ""
expect "GET /profiles" 200 || die "profiles unavailable"
PROFILES="$BODY"
PATIENT_ID="$(json_get '.[] | select(.role == "patient") | .id' <<<"$PROFILES" | head -1)"
DOCTOR_ID="$(json_get '.[] | select(.role == "doctor") | .id' <<<"$PROFILES" | head -1)"
REGISTRAR_ID="$(json_get '.[] | select(.role == "registrar") | .id' <<<"$PROFILES" | head -1)"
ADMIN_ID="$(json_get '.[] | select(.role == "super_admin") | .id' <<<"$PROFILES" | head -1)"
for v in PATIENT_ID DOCTOR_ID REGISTRAR_ID ADMIN_ID; do
  [ -n "${!v}" ] || die "profile picker missing role for $v"
done
ok "picked patient=$PATIENT_ID doctor=$DOCTOR_ID registrar=$REGISTRAR_ID super_admin=$ADMIN_ID"

# 2. create encounter
TODAY="$(date +%F)"
ENC_JSON=$(cat <<EOF
{"patient_id":"$PATIENT_ID","physician_name":"Smoke Test Doctor","facility_name":"Smoke Clinic",
 "encounter_date":"$TODAY","soap_subjective":"smoke test",
 "fhir_bundle":{"resourceType":"Bundle","type":"collection","entry":[]}}
EOF
)
req POST /encounters "$ENC_JSON" "X-Patient-Id: $PATIENT_ID"
expect "create encounter" 200 201
ENCOUNTER_ID="$(json_get '.id' <<<"$BODY")"

# 3. registrar requests consent
req POST /consent/requests "{\"patient_id\":\"$PATIENT_ID\",\"doctor_id\":\"$DOCTOR_ID\",\"reason\":\"smoke test\"}" \
  "X-Admin-Id: $REGISTRAR_ID"
expect "registrar consent request" 201 || die "cannot continue without consent request"
REQUEST_ID="$(json_get '.id' <<<"$BODY")"

# 4. patient approves
req POST "/consent/requests/$REQUEST_ID/approve" "" "X-Patient-Id: $PATIENT_ID"
expect "patient approve" 200 201 || die "cannot continue without grant"
GRANT_ID="$(json_get '.id' <<<"$BODY")"

# 5. doctor reads dossier
req GET "/patients/$PATIENT_ID/dossier" "" "X-Physician-Id: $DOCTOR_ID"
expect "doctor dossier with consent" 200
if [ -n "$ENCOUNTER_ID" ] && [ "$CODE" = "200" ]; then
  grep -q "$ENCOUNTER_ID" <<<"$BODY" && ok "dossier contains encounter" || bad "dossier missing encounter $ENCOUNTER_ID"
fi

# 6. patient revokes, doctor denied
req POST "/consent/grants/$GRANT_ID/revoke" "" "X-Patient-Id: $PATIENT_ID"
expect "patient revoke" 200
req GET "/patients/$PATIENT_ID/dossier" "" "X-Physician-Id: $DOCTOR_ID"
expect "doctor dossier after revoke" 403

# 7. identity guards on grant / break-glass
req POST /consent/grant "{\"patient_id\":\"$PATIENT_ID\",\"physician_id\":\"$DOCTOR_ID\"}"
expect "grant without identity header rejected" 401
req POST /consent/break-glass "{\"patient_id\":\"$PATIENT_ID\",\"treating_physician_name\":\"Smoke Doctor\",\"witness_staff_id\":\"W-001\",\"justification\":\"Unconscious patient in ER, needs allergy history now\"}" \
  "X-Admin-Id: $REGISTRAR_ID"
expect "break-glass without doctor id rejected" 422

# 8. break-glass
req POST /consent/break-glass "{\"patient_id\":\"$PATIENT_ID\",\"physician_id\":\"$DOCTOR_ID\",\"treating_physician_name\":\"Smoke Doctor\",\"witness_staff_id\":\"W-001\",\"justification\":\"short\"}" \
  "X-Admin-Id: $REGISTRAR_ID"
expect "break-glass short justification rejected" 400 422
req POST /consent/break-glass "{\"patient_id\":\"$PATIENT_ID\",\"physician_id\":\"$DOCTOR_ID\",\"treating_physician_name\":\"Smoke Doctor\",\"witness_staff_id\":\"W-001\",\"justification\":\"Unconscious patient in ER, needs allergy history now\"}" \
  "X-Admin-Id: $REGISTRAR_ID"
expect "break-glass valid justification + witness" 200 201

# 9. audit as super_admin
req GET "/audit/logs?limit=500" "" "X-Admin-Id: $ADMIN_ID"
if expect "audit logs as super_admin" 200; then
  ACTIONS="$(json_get '[.[].action_type] | join(" ")' <<<"$BODY")"
  for a in ENCOUNTER_CREATE CONSENT_REQUESTED CONSENT_APPROVED DOSSIER_VIEW CONSENT_REVOKED BREAK_GLASS_OVERRIDE; do
    grep -qw "$a" <<<"$ACTIONS" && ok "audit has $a" || bad "audit missing $a"
  done
fi

summary
[ "$FAIL" -eq 0 ]
