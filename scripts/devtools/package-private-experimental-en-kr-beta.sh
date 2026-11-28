#!/usr/bin/env bash
# Assemble private experimental EN→KR beta ZIP (no publish).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

VERSION="${DUALDRAFT_BETA_VERSION:-0.1.2-experimental-en-kr}"
STAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
PKG_NAME="dualdraft-experimental-en-kr-beta-${VERSION}"
OUT_ROOT="${DUALDRAFT_BETA_OUT:-$ROOT/stages/03-verify/output/private-experimental-en-kr-beta}"
STAGE="$OUT_ROOT/$PKG_NAME"
TEMPLATE="$ROOT/packaging/private-experimental-en-kr-beta"
MODEL_SRC="${DUALDRAFT_NMT_DIR:-$HOME/.cache/dualdraft/nmt/opus-mt-tc-big-en-ko-ft-tokv3-data-v3-clean-plain-int8}"
PINNED_SHA="ac0e825f6bba2d151c0e32a443944a756062e97bda18fbe5a321a28ff7956a8b"
PINNED_ID="opus-mt-tc-big-en-ko-ft-tokv3-data-v3-clean-plain-int8"

die() { echo "ERROR: $*" >&2; exit 1; }

sha256_file() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    sha256sum "$1" | awk '{print $1}'
  fi
}

ZIP_PATH="$OUT_ROOT/${PKG_NAME}.zip"
[[ ! -e "$STAGE" && ! -e "$ZIP_PATH" ]] || die "Package version already exists. Choose a new DUALDRAFT_BETA_VERSION or DUALDRAFT_BETA_OUT; existing artifacts are preserved."
[[ -d "$MODEL_SRC" ]] || die "Pinned model missing: $MODEL_SRC"
[[ -f "$MODEL_SRC/model.bin" ]] || die "Missing model.bin in $MODEL_SRC"
GOT="$(sha256_file "$MODEL_SRC/model.bin")"
[[ "$GOT" == "$PINNED_SHA" ]] || die "Refuse to package: model.bin sha $GOT ≠ $PINNED_SHA"

echo "==> Building single-file app HTML"
BUILD_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dd-beta-build.XXXXXX")"
trap 'rm -rf "$BUILD_DIR"' EXIT
# Build only the packaged artifact; preserve the working checkout's HTML.
"$ROOT/node_modules/.bin/vite" build --mode singlefile --outDir "$BUILD_DIR"

echo "==> Staging $STAGE"
mkdir -p "$STAGE/app" "$STAGE/runtime/engine/nmt" "$STAGE/runtime/functions/lib" \
  "$STAGE/models/$PINNED_ID" "$STAGE/runtime/smoke"

cp "$TEMPLATE/README.md" "$TEMPLATE/INSTALL.md" "$TEMPLATE/ATTRIBUTION.md" \
  "$TEMPLATE/QUALITY-STATUS.md" "$TEMPLATE/DISTRIBUTION-APPROVAL-CHECKLIST.md" "$STAGE/"
cp "$TEMPLATE/DualDraft-Experimental-EN-KR.sh" "$STAGE/"
chmod +x "$STAGE/DualDraft-Experimental-EN-KR.sh"
# macOS double-click wrapper
cp "$STAGE/DualDraft-Experimental-EN-KR.sh" "$STAGE/DualDraft-Experimental-EN-KR.command"
chmod +x "$STAGE/DualDraft-Experimental-EN-KR.command"

# App HTML (after Local labeling rebuild)
[[ -f "$BUILD_DIR/index.html" ]] || die "Built HTML not found"
cp "$BUILD_DIR/index.html" "$STAGE/app/DualDraft.html"
cp "$STAGE/app/DualDraft.html" "$STAGE/app/Open-DualDraft.html"

# Runtime engine slice (no caches, no research fixtures)
cp "$ROOT/engine/launch.mjs" "$ROOT/engine/server.mts" "$STAGE/runtime/engine/"
cp "$ROOT/engine/nmt/serve.py" "$ROOT/engine/nmt/child.mts" "$ROOT/engine/nmt/pinned.mts" \
  "$ROOT/engine/nmt/PINNED.md" \
  "$STAGE/runtime/engine/nmt/"
cp "$TEMPLATE/requirements.txt" "$STAGE/runtime/engine/nmt/requirements.txt"
cp "$ROOT/functions/lib/mt-rules.ts" "$STAGE/runtime/functions/lib/"
cp "$ROOT/functions/lib/translation-review.ts" "$STAGE/runtime/functions/lib/"

# Minimal package.json — exact versions from the verified clean-install lock.
cat >"$STAGE/runtime/package.json" <<EOF
{
  "name": "dualdraft-experimental-en-kr-runtime",
  "private": true,
  "version": "$VERSION",
  "type": "module",
  "dependencies": {
    "tsx": "4.23.15",
    "docx": "9.12.0",
    "jszip": "3.10.2"
  }
}
EOF
cp "$TEMPLATE/runtime-package-lock.json" "$STAGE/runtime/package-lock.json"
python3 - "$STAGE/runtime/package-lock.json" "$VERSION" <<'PY'
import json, sys
from pathlib import Path
p = Path(sys.argv[1])
lock = json.loads(p.read_text())
lock['version'] = lock['packages']['']['version'] = sys.argv[2]
p.write_text(json.dumps(lock, indent=2) + '\n')
PY

# Model weights (license-checked: CC-BY-4.0 with attribution).
# config.json is required by CTranslate2 (missing it fails with a null JSON type error).
for f in model.bin config.json source.spm target.spm \
  source_vocabulary.json target_vocabulary.json \
  tokenizer_config.json vocab.json manifest.json; do
  if [[ -f "$MODEL_SRC/$f" ]]; then
    cp "$MODEL_SRC/$f" "$STAGE/models/$PINNED_ID/"
  fi
done
# Ensure required set present
for f in model.bin config.json source.spm target.spm source_vocabulary.json target_vocabulary.json; do
  [[ -f "$STAGE/models/$PINNED_ID/$f" ]] || die "Failed to copy required $f"
done

cp "$TEMPLATE/smoke-clean-install.mts" "$STAGE/runtime/smoke/"

# MANIFEST
find "$STAGE" -type f ! -name 'CHECKSUMS.sha256' ! -name 'MANIFEST.json' | sort | while read -r f; do
  rel="${f#"$STAGE/"}"
  echo "$rel"
done >"$STAGE/.filelist"

python3 - <<PY
import hashlib, json, os
from pathlib import Path
stage = Path("$STAGE")
version = "$VERSION"
stamp = "$STAMP"
pinned_id = "$PINNED_ID"
pinned_sha = "$PINNED_SHA"
files = []
for p in sorted(stage.rglob("*")):
    if not p.is_file():
        continue
    if p.name in ("MANIFEST.json", "CHECKSUMS.sha256", ".filelist"):
        continue
    rel = str(p.relative_to(stage))
    h = hashlib.sha256(p.read_bytes()).hexdigest()
    files.append({"path": rel, "sha256": h, "bytes": p.stat().st_size})
manifest = {
    "name": "dualdraft-experimental-en-kr-beta",
    "version": version,
    "createdUtc": stamp,
    "status": "private-experimental",
    "publish": False,
    "qualityGates": {"agendaA": "FAIL", "broader": "UNMEASURED"},
    "model": {
        "experiment": "data-v3-clean-plain@800",
        "modelId": pinned_id,
        "modelBinSha256": pinned_sha,
        "license": "Opus base: CC-BY-4.0; app proprietary. See ATTRIBUTION.md.",
        "redistribution": "Private beta only; attribution required; do not publish",
    },
    "prerequisites": ["Node.js 20+", "Python 3.10+", "macOS or Linux"],
    "excludes": ["user documents", "research fixtures", "secrets", "caches", "node_modules", ".venv"],
    "files": files,
}
(stage / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n")
lines = []
for f in files:
    lines.append(f"{f['sha256']}  {f['path']}")
(stage / "CHECKSUMS.sha256").write_text("\n".join(lines) + "\n")
print(f"MANIFEST files={len(files)}")
PY
rm -f "$STAGE/.filelist"

# ZIP (no venv/node_modules — clean install creates those)
(
  cd "$OUT_ROOT"
  zip -rq "$ZIP_PATH" "$PKG_NAME" \
    -x "*/runtime/.venv/*" -x "*/runtime/node_modules/*" -x "*/runtime/engine.log" -x "*/runtime/engine.pid"
)

ZIP_SHA="$(sha256_file "$ZIP_PATH")"
echo "$ZIP_SHA  $(basename "$ZIP_PATH")" >"$OUT_ROOT/${PKG_NAME}.zip.sha256"

cat >"$OUT_ROOT/ZIP-INFO.md" <<EOF
# Private experimental EN→KR beta — ZIP info

| Field | Value |
|-------|--------|
| ZIP | \`$ZIP_PATH\` |
| sha256 | \`$ZIP_SHA\` |
| Version | \`$VERSION\` |
| Created (UTC) | \`$STAMP\` |
| Publish | **No** |

Model weights included under CC-BY-4.0 attribution (see \`ATTRIBUTION.md\` inside the ZIP).
Agenda A quality gates remain **FAIL / UNMEASURED**.
EOF

echo "==> Packaged"
echo "  dir: $STAGE"
echo "  zip: $ZIP_PATH"
echo "  sha256: $ZIP_SHA"
