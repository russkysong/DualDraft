#!/usr/bin/env bash
# Pre-release sanity checks for DualDraft agent workspace + AI agent kit.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
FAIL=0

check() {
  if [[ -f "$1" ]]; then
    echo "OK  $1"
  else
    echo "MISSING  $1"
    FAIL=1
  fi
}

echo "=== Maintainer skills ==="
for s in dualdraft-workspace dualdraft-format dualdraft-engine dualdraft-ship; do
  check "skills/$s/SKILL.md"
done

echo "=== Cursor Path 2 skill ==="
check ".cursor/skills/dualdraft-translator/SKILL.md"

echo "=== AI agent kit ==="
check consumer/ai-agent-kit/INSTRUCTIONS.md
check consumer/ai-agent-kit/SKILL.md
check consumer/ai-agent-kit/AI-AGENT-SETUP.md
for f in format-guide review-workflow markers-glossary ai-tools app-howto; do
  check "consumer/ai-agent-kit/knowledge/$f.md"
done

echo "=== Docs ==="
for f in choose-your-path ai-agent-kit agent-workspace agent-test-scenarios; do
  check "docs/$f.md"
done

echo "=== Layer 0 ==="
check AGENTS.md
check CONTEXT.md
if [[ -f AGENTS.private.md ]]; then
  echo "OK  AGENTS.private.md (owner local)"
else
  echo "NOTE  AGENTS.private.md absent (fine for public clones)"
fi
if [[ -e CLAUDE.md ]] || [[ -e .claude-plugin ]]; then
  echo "FAIL  Claude leftovers present (CLAUDE.md or .claude-plugin/)"
  FAIL=1
else
  echo "OK  no CLAUDE.md / .claude-plugin"
fi

echo "=== Plugin manifests ==="
python3 -c "import json; json.load(open('.cursor-plugin/plugin.json'))"
echo "OK  plugin JSON"

echo "=== Commands ==="
for c in dualdraft-setup dualdraft-status dualdraft-plan dualdraft-chat-kit; do
  check "commands/$c.md"
done

echo "=== Placeholders in _config ==="
if rg -q '\{\{' _config/ 2>/dev/null; then
  echo "WARN  {{PLACEHOLDER}} still in _config/ (run setup if intentional)"
else
  echo "OK  no {{ in _config/"
fi

echo "=== Translation policy drift ==="
for rule in \
  'src/engine.ts:const MAX_BATCH_TEXTS = 8' \
  'functions/api/translate.ts:const MAX_TEXTS = 8' \
  'shared/build-conventions.md:≤8 texts' \
  'skills/dualdraft-engine/SKILL.md:Gemma 4 → Mistral Small 3.1'; do
  file="${rule%%:*}"
  pattern="${rule#*:}"
  if rg -q -F "$pattern" "$file"; then
    echo "OK  $file contains $pattern"
  else
    echo "FAIL  $file missing $pattern"
    FAIL=1
  fi
done

if [[ $FAIL -ne 0 ]]; then
  echo "Validation FAILED"
  exit 1
fi
echo "Validation passed"
