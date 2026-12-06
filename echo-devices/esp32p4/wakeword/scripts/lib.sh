#!/usr/bin/env bash
# Shared helpers for the "Hey Charlie" (FR) KWS pipeline scripts.
#
# Source from the other scripts:
#     . "$(dirname "$0")/lib.sh"
#
# All scripts run INSIDE the training container. The whole wakeword/ directory is
# bind-mounted at /work, so:
#   /work/data     <- host wakeword/data
#   /work/runs     <- host wakeword/runs
#   /work/scripts  <- host wakeword/scripts   (edits need no image rebuild)
#   /work/config   <- host wakeword/config

set -euo pipefail

# ---- logging -------------------------------------------------------------
if [ -t 1 ]; then
    C_OK=$'\033[32m'; C_WARN=$'\033[33m'; C_ERR=$'\033[31m'; C_DIM=$'\033[2m'; C_END=$'\033[0m'
else
    C_OK=; C_WARN=; C_ERR=; C_DIM=; C_END=
fi
log()  { printf '%s[kws]%s %s\n' "$C_DIM" "$C_END" "$*"; }
ok()   { printf '%s[kws]%s %s\n' "$C_OK" "$C_END" "$*"; }
warn() { printf '%s[kws]%s %s\n' "$C_WARN" "$C_END" "$*" >&2; }
die()  { printf '%s[kws] ERROR:%s %s\n' "$C_ERR" "$C_END" "$*" >&2; exit 1; }

# ---- paths (override via env if needed) ----------------------------------
WORK="${WORK:-/work}"
DATA="${DATA:-$WORK/data}"
RUNS="${RUNS:-$WORK/runs}"
KWS_DIR="${KWS_DIR:-$WORK}"

# Baked into the image (see Dockerfile).
MWW_DIR="${MWW_DIR:-/opt/microWakeWord}"
PIPER_VOICES_DIR="${PIPER_VOICES_DIR:-/opt/piper-voices}"

ensure_dir() { mkdir -p "$1"; }
need_cmd()   { command -v "$1" >/dev/null 2>&1 || die "required command not found: $1"; }

# Resumable download: skips when the target already exists and is non-empty.
# Usage: fetch_url <url> <dest>
fetch_url() {
    local url="$1" dest="$2"
    ensure_dir "$(dirname "$dest")"
    if [ -s "$dest" ]; then
        log "already have $(basename "$dest")"
        return 0
    fi
    log "downloading $(basename "$dest")"
    wget -c -q --show-progress -O "$dest" "$url" || die "download failed: $url"
}

# Marker-based stage guard so re-runs can skip finished stages.
stage_done() { [ -f "$1" ]; }
mark_stage() { ensure_dir "$(dirname "$1")"; date -u +%FT%TZ > "$1"; }

# Count files matching a glob under a directory (0 if none).
count_files() { find "$1" -maxdepth 1 -name "$2" 2>/dev/null | wc -l | tr -d ' '; }
