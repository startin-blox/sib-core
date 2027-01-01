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
# Every commit counts, also one whose change was removed later: the branch is public. The value is never printed.
secrets='sk-or-v1-[0-9a-f]{20}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40}|npm_[A-Za-z0-9]{36}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
if { git log --format=%B -p --text "$base..agent-work"; cat "$OUT/summary.md" 2>/dev/null || true; } | grep -v '^-[^-]' | grep -E -- "$secrets" > /dev/null; then
  echo "Something that looks like a password or a key is in the work" >&2
  exit 3
fi
git diff --stat "$base" agent-work | tail -1
