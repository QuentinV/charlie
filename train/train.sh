#!/usr/bin/env bash
#
# One command: regenerate the router corpus, then train it in Docker.
#
#   ./train/train.sh                      # the LoRA run (needs a GPU)
#   ./train/train.sh --check              # validate the prompt, no GPU needed
#   ./train/train.sh --epochs 4 --batch 4 # anything after is passed to the script
#
# The corpus is generated on the *host*, because that is where the Node
# toolchain and the schema live: the training image never runs node, and the
# container only ever reads the JSONL it is given (mounted read-only, so a run
# cannot edit the data it is judged on).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT/train/docker-compose.yml"

compose() {
    if docker compose version >/dev/null 2>&1; then
        docker compose -f "$COMPOSE_FILE" "$@"
    elif command -v docker-compose >/dev/null 2>&1; then
        docker-compose -f "$COMPOSE_FILE" "$@"
    else
        echo "[train] docker compose is not available" >&2
        exit 1
    fi
}

# `--check` is the GPU-free smoke test: it is its own service so a machine
# without an NVIDIA runtime can still validate the corpus and the rendered
# prompt (that is the step that catches a broken dataset before a run is paid
# for).
service=train
if [ "${1:-}" = "--check" ]; then
    service=check
    shift
fi

echo "[train] regenerating the corpus (deterministic, from intents.yml + schema.ts)"
if command -v yarn >/dev/null 2>&1; then
    (cd "$ROOT/nodejs-apis" && yarn router-dataset)
elif command -v npx >/dev/null 2>&1; then
    (cd "$ROOT/nodejs-apis" && npx tsx src/ai/router/export.ts)
else
    echo "[train] neither yarn nor npx found: run 'yarn router-dataset' in nodejs-apis first" >&2
    exit 1
fi

mkdir -p "$ROOT/train/out"

echo "[train] running the '$service' service"
# `--build`: a cached rebuild is a few seconds, and it guarantees the image
# matches this Dockerfile (a stale image is how the torch/transformers pin went
# unnoticed the first time).
compose run --rm --build "$service" "$@"