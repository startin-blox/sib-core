#!/usr/bin/env bash
# Opens a draft PR from the agent's work, or reports why there is none. Never runs the agent's code.
# Env: ISSUE, BASE, WORK, OUT, FACTORY_DIR, GITHUB_RUN_ID, GH_TOKEN, GH_REPO, and RUN_URL when it runs on GitHub
set -euo pipefail
run=${RUN_URL:+ [Run]($RUN_URL)}
kept="in the run's folder, on the computer that ran it"
[ -z "${RUN_URL:-}" ] || kept='for 7 days, in the `result` artifact of the run'
summary() { sed 's/@/@\xe2\x80\x8b/g' "$OUT/summary.md" | head -c 20000; } # no accidental mentions
fail() { # reason, [text to add]
  gh issue edit "$ISSUE" --remove-label agent:working --add-label agent:failed
  printf 'The agent did not produce a pull request: %s.%s\n%s\n' "$1" "$run" "${2:-}" |
    gh issue comment "$ISSUE" --body-file -
  exit 0
}
[ -f "$OUT/result.json" ] || fail "the run stopped before it finished"
cost=$(jq -r '.cost * 100 | round / 100' "$OUT/result.json")
info="Model \`$(jq -r .model "$OUT/result.json")\`, $(jq -r .steps "$OUT/result.json") steps, reported cost \$$cost"
if [ "$(jq -r .finished "$OUT/result.json")" != true ]; then
  fail "it stopped before it finished. $info" "
Its changes were not published. They are kept $kept. This is what it reported:

---
$(summary)"
fi
[ -f "$OUT/work.bundle" ] || fail "it made no changes. $info"
reason=$(BASE_REF=HEAD "$FACTORY_DIR/check-work.sh" 2>&1) || fail "its changes were refused ($(tr '\n' ' ' <<<"$reason")). $info"

branch="agent/issue-$ISSUE-$GITHUB_RUN_ID"
git -C "$WORK" push -q origin "agent-work:refs/heads/$branch"
title=$(gh issue view "$ISSUE" --json title --jq .title)
{
  echo "Refs #$ISSUE. Written by an agent: review it before merging."
  echo
  summary
  printf '\n\n---\n%s.%s\n' "$info" "$run"
} > "$OUT/body.md"
if url=$(gh pr create --draft --base "$BASE" --head "$branch" --title "$title" --body-file "$OUT/body.md"); then
  gh issue edit "$ISSUE" --remove-label agent:working --add-label agent:review
  gh issue comment "$ISSUE" --body "Draft PR ready for review: $url. $info"
else
  fail "the branch \`$branch\` was pushed, but the PR could not be opened. Check that Actions may create pull requests"
fi
# Pushes made with the workflow token do not start CI, so start it here. A person's push does.
if [ -n "${RUN_URL:-}" ]; then
  gh workflow run ci.yml --ref "$branch"
  gh workflow run security.yml --ref "$branch" || echo "::warning::The security checks did not start"
fi
