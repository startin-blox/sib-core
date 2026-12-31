#!/usr/bin/env bash
# Works through the issues labelled agent:go and tier:local with the model on this computer.
# Usage: worker.sh               every ready issue, one draft PR each
#        worker.sh --try ISSUE   one issue of any tier; changes nothing on GitHub
# Env: REPO, BASE, STATE (where runs are kept), MAX_MINUTES, MAX_STEPS, MEMORY (limit of the agent's container)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
FACTORY_DIR=$(dirname "$HERE")
export GH_REPO=${REPO:-startin-blox/sib-core}
BASE=${BASE:-beta}
STATE=${STATE:-$HOME/.local/state/sib-factory}
IMAGE=factory-agent
NET=factory-local
OUTSIDE=factory-out
PROXY=factory-proxy
try=
case "${1:-}" in
  '') ;;
  --try) try=${2:?Give an issue number} ;;
  *) sed -n '2,5p' "$0"; exit 2 ;;
esac
model_ready() {
  podman exec factory-llm curl -fsS -m 5 localhost:8080/health > /dev/null 2>&1 ||
    { echo "The model is not running. Start it with model.sh start" >&2; exit 1; }
}
model_ready
# A computer that runs out of memory can freeze, so leave some free.
need=6
free=$(awk '/MemAvailable/ { print int($2 / 1048576) }' /proc/meminfo)
[ "$free" -ge "$need" ] || { echo "Only $free GB of memory is available, $need needed. Close some programs first." >&2; exit 1; }
mkdir -p "$STATE"
exec 9> "$STATE/lock"
flock -n 9 || { echo "Another worker is running" >&2; exit 1; }
podman build -q -t "$IMAGE" -f "$HERE/Containerfile" "$HERE" > /dev/null

# The agent's network is closed. This filter is on both networks and only lets the listed CDNs through.
podman network exists "$OUTSIDE" || podman network create "$OUTSIDE" > /dev/null
echo "nameserver $(podman network inspect "$OUTSIDE" --format '{{(index .Subnets 0).Gateway}}')" > "$STATE/resolv.conf"
trap 'podman rm -f -t 2 "$PROXY" > /dev/null 2>&1 || true' EXIT
podman rm -f -t 2 "$PROXY" > /dev/null 2>&1 || true
podman run -d --name "$PROXY" --network "$OUTSIDE" --network "$NET" --cap-drop all --security-opt no-new-privileges \
  --memory 256m -v "$STATE/resolv.conf:/etc/resolv.conf:ro,Z" -v "$HERE/proxy.mjs:/proxy/proxy.mjs:ro,z" \
  -v "$HERE/allowed-hosts.json:/proxy/allowed-hosts.json:ro,z" "$IMAGE" node /proxy/proxy.mjs 9>&- > /dev/null

# The agent's container: no GitHub access, no internet but the listed CDNs, none of this computer's files but the run's own folder.
box() {
  podman run --rm --cap-drop all --security-opt no-new-privileges --pids-limit 2000 --memory "${MEMORY:-4g}" --memory-swap "${MEMORY:-4g}" --shm-size 1g \
    -v "$job/work:/job/work:Z" -v "$job/out:/job/out:Z" "$@" 9>&-
}

run_issue() { # number, model
  local issue=$1 model=$2
  job="$STATE/issue-$issue-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$job/out" "$job/in/factory"
  cp -r "$FACTORY_DIR/." "$job/in/factory"
  cat "$HERE/AGENT.local.md" "$FACTORY_DIR/AGENT.md" > "$job/in/factory/AGENT.md"
  gh issue view "$issue" --json number,title,body > "$job/in/issue.json"
  git clone -q --branch "$BASE" "https://github.com/$GH_REPO.git" "$job/work"
  echo "Issue #$issue: installing dependencies"
  # An interrupted download leaves a broken copy in the Cypress cache, hence the second attempt.
  # The only step with internet access. It runs the base branch's code, before the agent starts.
  box -v factory-cypress:/root/.cache/Cypress -v factory-npm:/root/.npm -w /job/work "$IMAGE" \
    sh -c 'npm ci --no-audit --no-fund && { npx cypress verify || { npx cypress install --force && npx cypress verify; }; }' > "$job/install.log" 2>&1 ||
    { tail -20 "$job/install.log" >&2; return 1; }
  echo "Issue #$issue: the agent is working (log: $job/out/events.jsonl)"
  # Caches are overlays (:O), so an agent cannot leave anything in them for the next run.
  box --network "$NET" -v factory-cypress:/root/.cache/Cypress:O -v "$job/in:/job/in:ro,Z" \
    -e WORK=/job/work -e OUT=/job/out -e ISSUE_FILE=/job/in/issue.json -e MODEL="$model" \
    -e MAX_MINUTES="${MAX_MINUTES:-60}" -e MAX_STEPS="${MAX_STEPS:-}" \
    -e HTTP_PROXY="http://$PROXY:3128" -e HTTPS_PROXY="http://$PROXY:3128" \
    -e NO_PROXY=localhost,127.0.0.1,0.0.0.0,factory-llm \
    -e OPENCODE_CONFIG_CONTENT="$(cat "$HERE/provider.json")" -e OPENCODE_DISABLE_MODELS_FETCH=1 \
    "$IMAGE" /job/in/factory/run-agent.sh || echo "The agent's container failed" >&2
  # A link in the results could make the next step read, and publish, a file of this computer.
  find "$job/out" ! -type f ! -type d -delete
}

if [ -n "$try" ]; then
  run_issue "$try" "$(jq -r .models.local "$FACTORY_DIR/config.json")"
  jq -c . "$job/out/result.json"
  [ "$(jq -r .finished "$job/out/result.json")" = true ] || echo "The agent stopped before it finished: this would be reported on the issue, not published"
  [ -f "$job/out/work.bundle" ] || { echo "The agent made no changes. See $job/out" >&2; exit 1; }
  git clone -q --branch "$BASE" "https://github.com/$GH_REPO.git" "$job/check"
  WORK="$job/check" OUT="$job/out" BASE_REF=HEAD FACTORY_DIR="$FACTORY_DIR" "$FACTORY_DIR/check-work.sh"
  echo "Nothing was published. See the changes: git -C $job/check diff HEAD agent-work"
  exit 0
fi

while :; do
  model_ready # before an issue is taken, not after
  choice=$(PROVIDER=local/ GITHUB_REPOSITORY=$GH_REPO node "$FACTORY_DIR/pick.mjs")
  issue=$(jq -r '.issue // empty' <<< "$choice")
  [ -n "$issue" ] || { echo "Finished: $(jq -r .reason <<< "$choice")"; exit 0; }
  gh issue edit "$issue" --remove-label agent:go,agent:failed --add-label agent:working > /dev/null
  run_issue "$issue" "$(jq -r .model <<< "$choice")" || echo "Issue #$issue could not be run" >&2
  git clone -q --branch "$BASE" "$(gh repo view "$GH_REPO" --json url --jq .url).git" "$job/publish"
  ISSUE=$issue BASE=$BASE WORK="$job/publish" OUT="$job/out" FACTORY_DIR=$FACTORY_DIR \
    GITHUB_RUN_ID="local-$(date +%s)" "$FACTORY_DIR/publish.sh"
done
