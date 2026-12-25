#!/usr/bin/env bash
# Smoke test a deployed stack: health, readiness, and (with an API key and a source URL) the main flow: connect a read-only
# source, ask a question, check the guard refuses a write, save the answer as a report and run it.
# Use a key made for this test: it adds a source, questions and a report to its own account. It can run again.
# Usage: scripts/smoke.sh <base-url> [api-key] [source-url]
set -euo pipefail
BASE="${1:?usage: smoke.sh <base-url> [api-key] [source-url]}"
KEY="${2:-}"
SRC="${3:-}"
fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

[ "$(status "$BASE/healthz")" = 200 ] || fail "healthz"
[ "$(status "$BASE/readyz")" = 200 ] || fail "readyz"
[ "$(status "$BASE/v1/sources")" = 401 ] || fail "sources were served without a key"

if [ -n "$KEY" ] && [ -n "$SRC" ]; then
  AUTH=(-H "authorization: Bearer $KEY" -H "content-type: application/json")
  send() { curl -s -X "$1" "$BASE$2" "${AUTH[@]}" -d @-; }
  id_of() { grep -o '"id":[0-9]*' | head -1 | grep -o '[0-9]*'; }
  RUN="$(date +%s)-$RANDOM"

  SOURCE=$(echo "{\"name\":\"Smoke $RUN\",\"url\":\"$SRC\",\"schema\":\"sis\",\"hiddenColumns\":[\"students.email\"]}" | send POST /v1/sources | id_of) \
    || fail "connect the source"
  ANSWER=$(echo '{"question":"How many students by major?"}' | send POST "/v1/sources/$SOURCE/ask")
  echo "$ANSWER" | grep -q '"rows":\[\["' || fail "ask: $ANSWER"
  echo '{"sql":"DELETE FROM students"}' | send POST "/v1/sources/$SOURCE/ask" | grep -q '"outcome":"refused"' || fail "the guard let a DELETE through"
  echo '{"sql":"SELECT email FROM students"}' | send POST "/v1/sources/$SOURCE/ask" | grep -q 'not available for reporting' || fail "a hidden column was readable"
  REPORT=$(echo "{\"sourceId\":$SOURCE,\"title\":\"Smoke $RUN\",\"sql\":\"SELECT college, count(*) AS n FROM students GROUP BY 1\",\"chart\":{\"type\":\"bar\",\"x\":\"college\",\"y\":\"n\"}}" \
    | send POST /v1/reports | id_of) || fail "save a report"
  echo '{}' | send POST "/v1/reports/$REPORT/run" | grep -q "\"reportId\":$REPORT" || fail "run the report"
  curl -sf "$BASE/v1/questions?limit=5" "${AUTH[@]}" | grep -q '"outcome":"refused"' || fail "the refusals were not recorded"
fi
echo "smoke ok: $BASE"
