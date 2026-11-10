#!/bin/bash
# Fail-loud local setup for DualDraft MT (named Ollama model, LDS-style).
# Exits non-zero if Ollama, base model, or dualdraft-mt create fails.
set -euo pipefail

echo "=== DualDraft Local MT Setup ==="

if ! command -v ollama &>/dev/null; then
  echo "ERROR: Ollama is required. Install from https://ollama.com/download then re-run." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "Checking Ollama daemon..."
if ! ollama list >/dev/null 2>&1; then
  echo "ERROR: Cannot reach Ollama. Start it with: ollama serve" >&2
  exit 1
fi

MODELFILE="$SCRIPT_DIR/Modelfile"
if [[ ! -f "$MODELFILE" ]]; then
  echo "ERROR: Modelfile not found at $MODELFILE" >&2
  exit 1
fi

# Planned product baseline is qwen3.5:9b. Override only via DUALDRAFT_BASE_MODEL.
BASE_MODEL="${DUALDRAFT_BASE_MODEL:-qwen3.5:9b}"
echo "Selected base model: $BASE_MODEL"

if ! ollama list 2>/dev/null | awk 'NR>1 {print $1}' | grep -qE "^${BASE_MODEL}(:|$)"; then
  echo "ERROR: base model '$BASE_MODEL' is not installed." >&2
  echo "Installed models:" >&2
  ollama list >&2
  echo "Pull the planned baseline: ollama pull qwen3.5:9b" >&2
  echo "Or deliberately select an installed tag:" >&2
  echo "  DUALDRAFT_BASE_MODEL=qwen3.5:9b bash engine/setup.sh" >&2
  exit 1
fi

echo "Building local dualdraft-mt from $BASE_MODEL..."
TMP="$(mktemp)"
sed "s/^FROM .*/FROM ${BASE_MODEL}/" "$MODELFILE" > "$TMP"
ollama create dualdraft-mt -f "$TMP"
rm -f "$TMP"

if ! ollama show dualdraft-mt >/dev/null 2>&1; then
  echo "ERROR: dualdraft-mt model was not created. Check Ollama and Modelfile." >&2
  exit 1
fi

echo "Model dualdraft-mt is ready."
echo ""
echo "Setup complete."
echo "  Base model: $BASE_MODEL"
echo "  Named model: dualdraft-mt"
echo "Start the engine with: npm run engine:local"
