#!/usr/bin/env bash
# Dualdraft regression gate - locked fixtures amount/prior-notice/long-legal
# Optional live smoke: --live or REGRESSION_LIVE=1
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

LIVE=0
for arg in "$@"; do
  case "$arg" in
    --live|-l) LIVE=1 ;;
    --help|-h)
      echo "Usage: scripts/ci/regression-gate.sh [--live]"
      echo "Runs translation-quality amount|prior-notice|long-legal; optional smoke:live"
      exit 0
      ;;
  esac
done
if [[ "${REGRESSION_LIVE:-0}" == "1" ]]; then LIVE=1; fi
PASS=0
FAIL=0
run() {
  local name="$1"
  shift
  echo ""
  echo "==> $name"
  if "$@"; then
    echo "PASS $name"
    PASS=$((PASS + 1))
  else
    echo "FAIL $name"
    FAIL=$((FAIL + 1))
  fi
}
echo "Dualdraft regression gate (root=$ROOT)"
if [[ $LIVE -eq 1 ]]; then echo "Live smoke: ON"; else echo "Live smoke: OFF (pass --live to enable)"; fi

run "translation-quality (amount|prior-notice|long-legal)" \
  node --import tsx --test --test-name-pattern 'amount|prior-notice|long-legal' \
  scripts/tests/translation-quality.test.mts

if [[ $LIVE -eq 1 ]]; then
  run "smoke:live" npm run smoke:live
else
  echo ""
  echo "SKIP smoke:live (pass --live or REGRESSION_LIVE=1 to enable)"
fi

echo ""
echo "==== Dualdraft gate: $PASS passed, $FAIL failed ===="
[[ $FAIL -eq 0 ]]
