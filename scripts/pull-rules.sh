#!/usr/bin/env bash
# Overlay private DualDraft rules onto this checkout.
# Reads CODEBERG_TOKEN from the environment (or `bash -lc`); never prints it.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

token="${CODEBERG_TOKEN:-}"
if [[ -z "$token" ]]; then
  token="$(bash -lc 'printf %s "${CODEBERG_TOKEN:-}"')"
fi
if [[ -z "$token" ]]; then
  echo "pull-rules: CODEBERG_TOKEN is not set" >&2
  exit 1
fi

CACHE="$ROOT/.dualdraft-rules"
REPO_HTTPS="https://codeberg.org/russkysong/dualdraft-rules.git"
AUTH_HEADER="Authorization: token ${token}"
# Do not keep the token in a remote URL or in this process's printed commands.
git_auth() {
  git -c "http.extraHeader=${AUTH_HEADER}" "$@"
}

if [[ ! -d "$CACHE/.git" ]]; then
  rm -rf "$CACHE"
  git_auth clone --quiet --depth 1 "$REPO_HTTPS" "$CACHE"
else
  git_auth -C "$CACHE" fetch --quiet --depth 1 origin
  git -C "$CACHE" reset --quiet --hard origin/main
fi

MANIFEST="$CACHE/OVERLAY.manifest"
if [[ ! -f "$MANIFEST" ]]; then
  echo "pull-rules: OVERLAY.manifest missing in dualdraft-rules" >&2
  exit 1
fi

copied=0
while IFS= read -r rel || [[ -n "$rel" ]]; do
  [[ -z "$rel" || "$rel" == \#* ]] && continue
  src="$CACHE/$rel"
  if [[ ! -f "$src" ]]; then
    echo "pull-rules: missing overlay file: $rel" >&2
    exit 1
  fi
  mkdir -p "$(dirname "$ROOT/$rel")"
  cp -a "$src" "$ROOT/$rel"
  copied=$((copied + 1))
done < "$MANIFEST"

# Marker so tests can detect a full overlay. Gitignored.
printf 'ok\n' > "$ROOT/.dualdraft-rules-present"
echo "pull-rules: overlaid $copied files from dualdraft-rules@$(git -C "$CACHE" rev-parse --short HEAD)"
