#!/usr/bin/env bash
# Clean-install verification from a fresh directory (independent of the dev checkout).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT_ROOT="${DUALDRAFT_BETA_OUT:-$ROOT/stages/03-verify/output/private-experimental-en-kr-beta}"
VERSION="${DUALDRAFT_BETA_VERSION:-0.1.2-experimental-en-kr}"
PKG_NAME="dualdraft-experimental-en-kr-beta-${VERSION}"
ZIP="$OUT_ROOT/${PKG_NAME}.zip"
REPORT_DIR="$OUT_ROOT/clean-install-verify-$VERSION"
FRESH="${DUALDRAFT_BETA_FRESH:-/tmp/dualdraft-beta-clean-install-$$}"

die() { echo "ERROR: $*" >&2; exit 1; }

[[ -f "$ZIP" ]] || die "ZIP missing: $ZIP — run scripts/devtools/package-private-experimental-en-kr-beta.sh first"

echo "==> Fresh extract → $FRESH"
[[ ! -e "$FRESH" ]] || die "Fresh directory already exists; choose a new DUALDRAFT_BETA_FRESH. Existing contents are preserved."
mkdir -p "$FRESH"
unzip -q "$ZIP" -d "$FRESH"
TREE="$FRESH/$PKG_NAME"
[[ -d "$TREE" ]] || die "Expected $TREE after unzip"

# Ensure we are not accidentally using the development checkout paths
case "$TREE" in
  "$ROOT"|"$ROOT"/*) die "Fresh tree must not be inside the development checkout" ;;
esac

# Use a free port so a leftover engine on 23173 cannot contaminate the smoke.
export DUALDRAFT_ENGINE_PORT="${DUALDRAFT_ENGINE_PORT:-23177}"
export DUALDRAFT_BETA_SMOKE=1
export DUALDRAFT_BETA_SMOKE_OUT="$REPORT_DIR/smoke-out"
mkdir -p "$DUALDRAFT_BETA_SMOKE_OUT"

echo "==> Launcher API smoke (isolated dependencies + one translation + separate DOCX writer)"
# Do not inherit DUALDRAFT_NMT_DIR from the developer machine
env -u DUALDRAFT_NMT_DIR -u DUALDRAFT_NMT_PYTHON \
  DUALDRAFT_ENGINE_PORT="$DUALDRAFT_ENGINE_PORT" \
  DUALDRAFT_BETA_SMOKE=1 \
  DUALDRAFT_BETA_SMOKE_OUT="$DUALDRAFT_BETA_SMOKE_OUT" \
  "$TREE/DualDraft-Experimental-EN-KR.sh"

# Labeling check on packaged HTML
if grep -q 'Local (Ollama)' "$TREE/app/DualDraft.html"; then
  die "Packaged HTML still shows 'Local (Ollama)' — rebuild required"
fi
grep -q '>Local<' "$TREE/app/DualDraft.html" || die "Packaged HTML missing Local chip label"

# Confirm ZIP itself has no secrets, caches, or vendored envs
if unzip -l "$ZIP" | grep -E '(^|/)(\.env|credentials\.json|.*\.pem)(/|$)' >/dev/null; then
  die "Secrets-like files found in ZIP"
fi
if unzip -l "$ZIP" | grep -E 'node_modules|\.venv|__pycache__|\.cache/' >/dev/null; then
  die "ZIP must not include node_modules, .venv, __pycache__, or .cache"
fi

ZIP_SHA="$(shasum -a 256 "$ZIP" | awk '{print $1}')"
cat >"$REPORT_DIR/verification-report.md" <<EOF
# Clean-install verification report

| Field | Value |
|-------|--------|
| When (UTC) | $(date -u +%Y-%m-%dT%H:%M:%SZ) |
| ZIP | \`$ZIP\` |
| ZIP sha256 | \`$ZIP_SHA\` |
| Fresh directory | \`$FRESH\` (independent of dev checkout) |
| Engine port | \`$DUALDRAFT_ENGINE_PORT\` |
| API smoke | PASS (see \`smoke-out/clean-install-smoke.json\`) |
| Packaged-browser import / export | Not exercised by this script |
| Local labeling | PASS (no \`Local (Ollama)\` in packaged HTML) |
| Quality gates | Agenda A remains **FAIL / UNMEASURED** (unchanged) |
| Publish | **Not performed** |

## Smoke evidence

\`\`\`json
$(cat "$DUALDRAFT_BETA_SMOKE_OUT/clean-install-smoke.json")
\`\`\`

## Notes

- Python deps installed only under \`runtime/.venv\` in the fresh tree.
- Model identity matched pinned \`data-v3-clean-plain@800\`.
- Smoke uses one sentence and its own DOCX writer; browser upload/export needs separate verification.
- Default Hosted route unchanged; experimental path opt-in via launcher only.
EOF

cp "$OUT_ROOT/${PKG_NAME}.zip.sha256" "$REPORT_DIR/" 2>/dev/null || true
echo "==> Report: $REPORT_DIR/verification-report.md"
echo "FRESH_TREE=$FRESH"
