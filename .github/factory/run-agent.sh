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

steps_done() { jq -s '[.[] | select(.type == "step_finish")] | length' "$OUT/events.jsonl"; }
run_agent() {
  status=0
  OPENCODE_CONFIG="$HERE/opencode.json" OPENCODE_DISABLE_AUTOUPDATE=1 \
    node "$HERE/guard.mjs" "$OUT/events.jsonl" \
    opencode run --print-logs --log-level ERROR --auto --format json --model "$MODEL" --title "issue-$number" \
    < "$OUT/prompt.md" 2> "$OUT/agent.log" || status=$?
  grep '^Guard:' "$OUT/agent.log" || true
}
# A crash before the first step has done and cost nothing: show why, which the kept results do not, and try once more.
# 124 is a limit of guard.mjs, not a crash.
crashed() { [ "$status" != 0 ] && [ "$status" != 124 ] && [ "$(steps_done)" = 0 ]; }
show_crash() {
  echo "The agent crashed before its first step (exit $status). Its last messages:"
  { tail -n 40 "$OUT/agent.log"; jq -c 'select(.type == "error")' "$OUT/events.jsonl" | tail -n 5; } | cut -c1-500 | sed 's/^/  /'
}
# OpenCode ships with an older list of models and downloads the current one while it starts. When that is late, a recent
# model is "not found" and the run crashes, so get the list first.
case "$MODEL" in
  openrouter/*)
    for _ in 1 2 3; do
      timeout 60 opencode models --refresh > "$OUT/models.txt" 2>&1 < /dev/null || true
      if grep -qF "$MODEL" "$OUT/models.txt"; then break; fi
      sleep "${RETRY_SECONDS:-15}"
    done
    grep -qF "$MODEL" "$OUT/models.txt" || echo "::warning::$MODEL is not in the list of models of OpenCode"
    ;;
esac
run_agent
if crashed; then
  show_crash
  echo "Trying once more."
  sleep "${RETRY_SECONDS:-15}"
  run_agent
  if crashed; then show_crash; fi
fi

# Keep anything the agent forgot to commit; the reviewer sees it as a separate commit.
git add -A
git diff --cached --quiet || git commit -q --no-verify -m "chore: uncommitted agent changes for #$number"

jq -rs '[.[] | select(.type == "text") | .part.text] | last // "The agent left no summary."' "$OUT/events.jsonl" > "$OUT/summary.md"
cost=$(jq -s '[.[] | select(.type == "step_finish") | .part.cost // 0] | add // 0' "$OUT/events.jsonl")
steps=$(steps_done)
# At its own step limit OpenCode asks the model for a summary and reports success, so count the steps here.
soft=$(jq .agent.build.steps "$HERE/opencode.json")
finished=true
if [ "$status" != 0 ] || [ "$steps" -ge "$soft" ]; then finished=false; fi
commits=$(git rev-list --count "$base..HEAD")
# The results are public. Only this job knows the key, so look for it here, as it is and in base64.
if [ -n "${OPENROUTER_API_KEY:-}" ]; then
  { git log --format=%B -p --text "$base..agent-work"; cat "$OUT/summary.md"; } > "$OUT/published.txt"
  if grep -qF -e "$OPENROUTER_API_KEY" -e "$(printf %s "$OPENROUTER_API_KEY" | base64 -w0 | cut -c1-40)" "$OUT/published.txt"; then
    echo "::error::The OpenRouter key was in the work of the agent. Nothing is published. Replace the key."
    echo "The OpenRouter key was in the work, so nothing was kept. Replace the key before the next run." > "$OUT/summary.md"
    finished=false
    commits=0
  fi
  rm "$OUT/published.txt"
fi
[ "$commits" -gt 0 ] && git bundle create -q "$OUT/work.bundle" "$base..agent-work"
jq -n --argjson issue "$number" --arg model "$MODEL" --arg base "$base" --argjson cost "$cost" --argjson steps "$steps" \
  --argjson commits "$commits" --argjson exit "$status" --argjson finished "$finished" '$ARGS.named' | tee "$OUT/result.json"
