#!/usr/bin/env bash
# Automated DualDraft tests (no manual agent sessions).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
LOG="$ROOT/stages/03-verify/output/automated-test-run.md"
mkdir -p "$(dirname "$LOG")"
TS="$(date -u +"%Y-%m-%d %H:%M UTC")"
FAIL=0

run() {
  local name="$1"
  shift
  if "$@" > /tmp/dd-test-out.txt 2>&1; then
    echo "PASS $name"
    echo "- **$name**: PASS" >> "$LOG"
  else
    echo "FAIL $name"
    echo "- **$name**: FAIL" >> "$LOG"
    echo '```' >> "$LOG"
    tail -30 /tmp/dd-test-out.txt >> "$LOG"
    echo '```' >> "$LOG"
    FAIL=1
  fi
}

cat > "$LOG" << EOF
# Automated test run

| When | $TS |
|------|-----|

## Results

EOF

run "npm run check" npm run check
run "npm run validate:agent" npm run validate:agent
for t in scripts/tests/*.test.mts; do
  run "node --import tsx --test $t" node --import tsx --test "$t"
done
run "npm run build" npm run build
run "npm run build:site" npm run build:site

# Pipeline status (T2 partial)
{
  echo ""
  echo "## Pipeline status (T2 partial)"
  for stage in 01-plan 02-implement 03-verify 04-ship; do
  count=$(find "stages/$stage/output" -type f ! -name '.gitkeep' 2>/dev/null | wc -l | tr -d ' ')
  if [[ "$count" -gt 0 ]]; then
    state="COMPLETE ($count files)"
  else
    state="EMPTY"
  fi
  echo "- $stage: $state"
  done
} >> "$LOG"

if [[ $FAIL -ne 0 ]]; then
  echo "" >> "$LOG"
  echo "**Overall: FAIL**" >> "$LOG"
  exit 1
fi
echo "" >> "$LOG"
echo "**Overall: PASS**" >> "$LOG"
echo "Wrote $LOG"
