#!/usr/bin/env bash
# Starts or stops the model on the local GPU. Usage: MODEL_FILE=/path/to/first.gguf model.sh start | stop
# Env: CTX (context size; lower it if memory runs out)
set -euo pipefail
NET=factory-local
NAME=factory-llm
case "${1:-}" in
  stop) podman rm -f -t 5 "$NAME" > /dev/null; echo "Stopped"; exit 0 ;;
  start) ;;
  *) sed -n '2,3p' "$0"; exit 2 ;;
esac
file=$(realpath "${MODEL_FILE:?Set MODEL_FILE to the first .gguf file}")
# A computer that runs out of memory can freeze, so leave some free.
need=10
free=$(awk '/MemAvailable/ { print int($2 / 1048576) }' /proc/meminfo)
[ "$free" -ge "$need" ] || { echo "Only $free GB of memory is available, $need needed. Close some programs first." >&2; exit 1; }
# An internal network has no route to the internet or to this computer's network.
podman network exists "$NET" || podman network create --internal "$NET" > /dev/null
podman rm -f -t 5 "$NAME" > /dev/null 2>&1 || true
# --cache-ram: by default the server keeps up to 8 GB of old conversations in memory.
podman run -d --name "$NAME" --network "$NET" --device nvidia.com/gpu=all \
  --security-opt label=disable --cap-drop all --security-opt no-new-privileges --memory 8g --memory-swap 8g \
  -v "$(dirname "$file"):/models:ro" "${LLAMA_IMAGE:-ghcr.io/ggml-org/llama.cpp:server-cuda}" \
  --model "/models/$(basename "$file")" --alias qwen4-35b-a3b --host 0.0.0.0 --port 8080 \
  --ctx-size "${CTX:-65536}" --parallel 1 --cache-ram 1024 --n-gpu-layers 99 --moe-cache-fit \
  --load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU \
  --jinja --temp 1.0 --top-p 0.95 --top-k 20 --min-p 0.0 > /dev/null
for _ in $(seq 100); do
  podman exec "$NAME" curl -fsS -m 2 localhost:8080/health > /dev/null 2>&1 && { echo "Ready"; exit 0; }
  [ "$(podman inspect -f '{{.State.Running}}' "$NAME")" = true ] || break
  sleep 1
done
podman logs --tail 30 "$NAME" >&2
echo "The model did not start. If the GPU is out of memory, close other programs or lower CTX." >&2
exit 1
