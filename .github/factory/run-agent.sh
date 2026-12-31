#!/usr/bin/env bash
# Runs the agent on one issue. No GitHub credentials are available here.
# Env: WORK (git checkout), OUT (results), ISSUE_FILE (json: number,title,body), MODEL; limits: see guard.mjs
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
number=$(jq -r .number "$ISSUE_FILE")
{ cat "$HERE/AGENT.md"; printf '\n---\n'; jq -r '"# Issue #\(.number): \(.title)\n\n\(.body)"' "$ISSUE_FILE"; } > "$OUT/prompt.md"
cd "$WORK"
git config user.name "sib-core agent"
git config user.email "agent@users.noreply.github.com"
git switch -q -c agent-work
base=$(git rev-parse HEAD)
mkdir -p .factory && cp "$HERE/test.mjs" .factory/ && echo '/.factory/' >> "$(git rev-parse --git-path info/exclude)"

status=0
OPENCODE_CONFIG="$HERE/opencode.json" OPENCODE_DISABLE_AUTOUPDATE=1 \
  node "$HERE/guard.mjs" "$OUT/events.jsonl" \
  opencode run --auto --format json --model "$MODEL" --title "issue-$number" \
  < "$OUT/prompt.md" 2> "$OUT/agent.log" || status=$?
grep '^Guard:' "$OUT/agent.log" || true

# Keep anything the agent forgot to commit; the reviewer sees it as a separate commit.
git add -A
git diff --cached --quiet || git commit -q --no-verify -m "chore: uncommitted agent changes for #$number"

jq -rs '[.[] | select(.type == "text") | .part.text] | last // "The agent left no summary."' "$OUT/events.jsonl" > "$OUT/summary.md"
cost=$(jq -s '[.[] | select(.type == "step_finish") | .part.cost // 0] | add // 0' "$OUT/events.jsonl")
steps=$(jq -s '[.[] | select(.type == "step_finish")] | length' "$OUT/events.jsonl")
# At its own step limit OpenCode asks the model for a summary and reports success, so count the steps here.
soft=$(jq .agent.build.steps "$HERE/opencode.json")
finished=true
if [ "$status" != 0 ] || [ "$steps" -ge "$soft" ]; then finished=false; fi
commits=$(git rev-list --count "$base..HEAD")
[ "$commits" -gt 0 ] && git bundle create -q "$OUT/work.bundle" "$base..agent-work"
jq -n --argjson issue "$number" --arg model "$MODEL" --arg base "$base" --argjson cost "$cost" --argjson steps "$steps" \
  --argjson commits "$commits" --argjson exit "$status" --argjson finished "$finished" '$ARGS.named' | tee "$OUT/result.json"
