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
    speech
    no_speech
    dinner_party
    dinner_party_eval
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

# Normalise the layout. MmapFeatureGenerator needs <set>/<mode>/**/*_mmap/ where <mode>
# is training/validation/testing/validation_ambient/testing_ambient. Archives may nest a
# single top-level folder; flatten it so <set>/training/ exists.
for set in "${SETS[@]}"; do
    d="$NEG_DIR/$set"
    [ -d "$d" ] || continue

    if [ ! -d "$d/training" ]; then
        nested="$(find "$d" -mindepth 1 -maxdepth 4 -type d -name training -print -quit 2>/dev/null || true)"
        if [ -n "$nested" ]; then
            parent="$(dirname "$nested")"
            log "flattening $set ($parent -> $d)"
            shopt -s dotglob nullglob
            for entry in "$parent"/*; do
                [ -e "$entry" ] || continue
                mv "$entry" "$d/" 2>/dev/null || true
            done
            shopt -u dotglob nullglob
            rmdir -p "$parent" 2>/dev/null || true
        fi
    fi

    # Fallback: a single wrapper directory with nothing else -> flatten it.
    if [ ! -d "$d/training" ]; then
        kids="$(find "$d" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
        files="$(find "$d" -mindepth 1 -maxdepth 1 -type f | wc -l | tr -d ' ')"
        if [ "$kids" = "1" ] && [ "$files" = "0" ]; then
            child="$(find "$d" -mindepth 1 -maxdepth 1 -type d -print -quit)"
            log "flattening $set ($child -> $d)"
            shopt -s dotglob nullglob
            mv "$child"/* "$d"/ 2>/dev/null || true
            shopt -u dotglob nullglob
            rmdir "$child" 2>/dev/null || true
        fi
    fi

    if [ -d "$d/training" ]; then
        ok "$set: $(find "$d" -type d -name '*_mmap' | wc -l | tr -d ' ') mmap dir(s)"
    else
        warn "$set: no 'training/' dir -- archive contents:"
        find "$d" -maxdepth 3 | sed 's/^/    /'
    fi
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
