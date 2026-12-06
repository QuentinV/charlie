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
# Resumable: a leaf (voice) dir is skipped once it has output clips.
. "$(dirname "$0")/lib.sh"

IN="$DATA/positives_raw"
OUT="$DATA/positives_augmented"
MARK="$DATA/.markers/augment_positives.done"
SR="${POS_RAW_SAMPLE_RATE:-22050}"     # input rate (Piper default)

[ -d "$IN" ] || die "no raw positives at $IN (run generate_positives.sh first)"
ensure_dir "$OUT"

# piper's augmenter only reads *.wav directly in a directory (it does NOT recurse),
# so run it once per leaf directory (one per voice) and mirror the relative path
# into $OUT, preserving the <phrase>/<voice>/ layout that prepare_features.py expects.
while IFS= read -r src; do
    rel="${src#"$IN"/}"
    dst="$OUT/$rel"
    if [ -d "$dst" ] && [ -n "$(ls -A "$dst" 2>/dev/null || true)" ]; then
        ok "augmented exists: $rel"
        continue
    fi
    ensure_dir "$dst"
    log "augmenting $rel"
    python -m piper_sample_generator.augment --sample-rate "$SR" "$src" "$dst" \
        || die "augment failed for $rel"
done < <(find "$IN" -type f -name '*.wav' -exec dirname {} \; | sort -u)

mark_stage "$MARK"
ok "augmented positives under $OUT"
