#!/usr/bin/env bash
# Download the canonical microWakeWord negative feature sets (mmap_ninja) and
# unpack them into data/negative_features/.
#
# These are the real, diverse negatives microWakeWord ships for training:
#   speech_background       LibriSpeech + VOiCES  (ambient speech)
#   no_speech_background    FMA-medium + FSD50K + WHAM!  (music / noise)
#   dinner_party_background CHiME6 train + dev/eval + DiPCo (dinner party)
#   speech / no_speech / dinner_party / dinner_party_eval  (10 ms-step variants)
#
# Resumable: existing (non-empty) dirs are skipped, downloads use wget -c.
#
# NOTE (French focus): these are largely English-centric. Phase 1 uses them as
# the base so the loop is correct end to end; add French speech negatives later
# (see docs/wake-word-training.md, "French negatives").
. "$(dirname "$0")/lib.sh"

NEG_DIR="$DATA/negative_features"
DL_DIR="$DATA/downloads"
MARK="$DATA/.markers/fetch_negatives.done"

HF_BASE="https://huggingface.co/datasets/kahrendt/microwakeword/resolve/main"
SETS=(
    speech_background
    no_speech_background
    dinner_party_background
    dinner_party_eval
    speech
    no_speech
    dinner_party
)

ensure_dir "$NEG_DIR"

for set in "${SETS[@]}"; do
    if [ -d "$NEG_DIR/$set" ] && [ -n "$(ls -A "$NEG_DIR/$set" 2>/dev/null || true)" ]; then
        ok "negatives already unpacked: $set"
        continue
    fi
    zip="$DL_DIR/${set}.zip"
    fetch_url "$HF_BASE/${set}.zip" "$zip"
    log "unpacking $set"
    ensure_dir "$NEG_DIR/$set"
    unzip -q -o "$zip" -d "$NEG_DIR/$set"
done

# Optional: raw background noise for positive augmentation. Populate this with
# French TV/radio/kitchen audio to enable background mixing in
# prepare_features.py; the pipeline runs fine without it.
ensure_dir "$DATA/background"

# Optional: room impulse responses. If empty, prepare_features.py falls back to
# the impulses bundled with piper-sample-generator.
ensure_dir "$DATA/rir"

mark_stage "$MARK"
ok "negatives ready under $NEG_DIR"
