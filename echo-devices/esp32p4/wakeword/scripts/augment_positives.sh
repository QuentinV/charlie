#!/usr/bin/env bash
# Pre-pass augmentation of the TTS positives with piper-sample-generator's
# augmenter: random volume, room impulse response, and resample to 16 kHz.
#
# microWakeWord also augments during feature generation; running this pre-pass
# as well widens the synthetic variability, which is the main quality lever in
# the TTS-only phase.
#
# Output: data/positives_augmented/<phrase_id>/<voice>/*.wav   (16000 Hz mono)
#
# Resumable: a phrase dir is skipped once it has output clips.
. "$(dirname "$0")/lib.sh"

IN="$DATA/positives_raw"
OUT="$DATA/positives_augmented"
MARK="$DATA/.markers/augment_positives.done"
SR="${POS_RAW_SAMPLE_RATE:-22050}"     # input rate (Piper default)

[ -d "$IN" ] || die "no raw positives at $IN (run generate_positives.sh first)"
ensure_dir "$OUT"

# The augmenter walks a directory tree; process each phrase dir on its own so a
# re-run skips finished phrases.
find "$IN" -mindepth 1 -maxdepth 1 -type d -print0 | while IFS= read -r -d '' pdir; do
    name="$(basename "$pdir")"
    dst="$OUT/$name"
    if [ -d "$dst" ] && [ -n "$(ls -A "$dst" 2>/dev/null || true)" ]; then
        ok "augmented exists: $name"
        continue
    fi
    ensure_dir "$dst"
    log "augmenting $name"
    python -m piper_sample_generator.augment --sample-rate "$SR" "$pdir" "$dst" \
        || die "augment failed for $name"
done

mark_stage "$MARK"
ok "augmented positives under $OUT"
