#!/usr/bin/env bash
# Generate French TTS positives for the "Hey Charlie" wake word with Piper.
#
# Phase 1 is TTS-only: positives come exclusively from Piper TTS. We maximise
# speaker/channel variety by using EVERY French voice baked into the image and
# several speaking speeds, and by generating phonetic spelling variants of each
# of the three accepted phrases.
#
# Output: data/positives_raw/<phrase_id>/<voice>/*.wav   (22050 Hz mono)
#
# Resumable: a (phrase, voice) pair is skipped once it already has N clips.
. "$(dirname "$0")/lib.sh"

POS_RAW="$DATA/positives_raw"
MARK="$DATA/.markers/generate_positives.done"

N="${POS_PER_TEXT_VOICE:-500}"          # clips per (text, voice)
BATCH="${POS_BATCH_SIZE:-50}"           # piper batch size (GPU memory)
LENGTH_SCALES="${POS_LENGTH_SCALES:-1.0 0.95 1.05 0.9 1.1}"

# phrase_id | spoken text. Phonetic spellings help the French phonemizer.
PHRASE_SPECS=(
    "dis_charlie|dis charlie"
    "dis_charlie|di charlie"
    "dis_charlie|disse charlie"
    "salut_charlie|salut charlie"
    "salut_charlie|salu charlie"
    "ok_charlie|ok charlie"
    "ok_charlie|au quai charlie"
)

need_cmd python
shopt -s nullglob
VOICES=("$PIPER_VOICES_DIR"/*.onnx)
[ "${#VOICES[@]}" -gt 0 ] || die "no Piper voices found in $PIPER_VOICES_DIR"
log "voices: $(printf '%s ' "${VOICES[@]##*/}")"

for spec in "${PHRASE_SPECS[@]}"; do
    id="${spec%%|*}"
    text="${spec#*|}"
    for voice in "${VOICES[@]}"; do
        vslug="$(basename "$voice" .onnx)"
        out="$POS_RAW/$id/$vslug"
        ensure_dir "$out"
        have="$(count_files "$out" '*.wav')"
        if [ "$have" -ge "$N" ]; then
            ok "positives exist: $id / $vslug ($have)"
            continue
        fi
        log "TTS $id / $vslug: '$text' -> $N clips"
        python -m piper_sample_generator "$text" \
            --model "$voice" \
            --max-samples "$N" \
            --batch-size "$BATCH" \
            --length-scales $LENGTH_SCALES \
            --output-dir "$out" \
            || die "piper_sample_generator failed for '$text' ($vslug)"
    done
done

mark_stage "$MARK"
ok "TTS positives under $POS_RAW"
