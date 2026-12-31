#!/usr/bin/env bash
# Imports the agent's bundle and refuses unsafe changes. Env: WORK, OUT, BASE_REF, FACTORY_DIR
set -euo pipefail
cd "$WORK"
base=$(git rev-parse "$BASE_REF")
[ "$(jq -r .base "$OUT/result.json")" = "$base" ] || { echo "The base branch moved during the run" >&2; exit 3; }
git bundle verify -q "$OUT/work.bundle"
git fetch -q "$OUT/work.bundle" agent-work:agent-work
git merge-base --is-ancestor "$base" agent-work || { echo "The work does not start from the base branch" >&2; exit 3; }
bad=0
while IFS= read -r -d '' file; do
  while IFS= read -r p; do
    case "$file" in "$p"*) echo "Protected path changed: $file" >&2; bad=1;; esac
  done < <(jq -r '.protectedPaths[]' "$FACTORY_DIR/config.json")
done < <(git diff --name-only --no-renames -z "$base" agent-work)
[ "$bad" = 0 ] || exit 3
git diff --stat "$base" agent-work | tail -1
