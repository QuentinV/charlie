#!/usr/bin/env bash
# End-to-end Phase-1 pipeline: features -> config -> train -> export.
#
# Assumes fetch_negatives.sh, generate_positives.sh and augment_positives.sh
# have already run (or run `make all`, which chains them).
. "$(dirname "$0")/lib.sh"

SCRIPTS_DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG_PY="$KWS_DIR/config/build_training_config.py"

TRAIN_DIR="${TRAIN_DIR:-$RUNS/hey_charlie}"
CFG="${CFG:-$RUNS/training_parameters.yaml}"
MODEL_NAME="${MODEL_NAME:-hey_charlie}"
HOLDOUT_VOICE="${HOLDOUT_VOICE:-fr_FR-mls-medium}"   # positives -> validation/
TEST_VOICE="${TEST_VOICE:-fr_FR-mls_1840-low}"       # positives -> testing/
SAMPLES="${POS_SAMPLES:-30000}"

need_cmd python

# 1. Features (positives + French negatives). prepare_features.py is idempotent per
#    mmap, so it is always safe to run -- and this way a layout change takes effect.
log "preparing features"
python "$SCRIPTS_DIR/prepare_features.py" \
    --samples "$SAMPLES" \
    --holdout-voice "$HOLDOUT_VOICE" \
    --test-voice "$TEST_VOICE" \
    || die "prepare_features.py failed"
log "mmap feature dirs:"
find "$DATA/features" -maxdepth 4 -type d -name '*_mmap' 2>/dev/null | sort | sed 's/^/  /'

# 2. Training config.
log "building training config"
python "$CONFIG_PY" --output "$CFG" --train-dir "$TRAIN_DIR" || die "config build failed"

# 3. Train and quantize/convert the streaming model.
# TensorFlow's official wheels ship no sm_120 (Blackwell) kernels, so the GPU path
# fails on the RTX 5060 (CUDA_ERROR_INVALID_PTX / note "not built with CUDA kernel
# binaries compatible with compute capability 12.0"). Run TF training on CPU: the
# model is tiny, feature generation is CPU-only anyway, and torch (Piper) keeps the
# GPU. Override with TF_CUDA_VISIBLE_DEVICES if you ever have an sm_120-capable TF.
log "training on CPU (checkpoints under $TRAIN_DIR; resumes if interrupted)"
CUDA_VISIBLE_DEVICES="${TF_CUDA_VISIBLE_DEVICES:--1}" python -m microwakeword.model_train_eval \
    --training_config="$CFG" \
    --train 1 \
    --restore_checkpoint 1 \
    --test_tf_nonstreaming 0 \
    --test_tflite_nonstreaming 0 \
    --test_tflite_nonstreaming_quantized 0 \
    --test_tflite_streaming 0 \
    --test_tflite_streaming_quantized 1 \
    --use_weights "best_weights" \
    mixednet \
    --pointwise_filters "64,64,64,64" \
    --repeat_in_block "1, 1, 1, 1" \
    --mixconv_kernel_sizes '[5], [7,11], [9,15], [23]' \
    --residual_connection "0,0,0,0" \
    --first_conv_filters 32 \
    --first_conv_kernel_size 5 \
    --stride 3 \
    || die "training failed"

# 4. Export the quantized streaming tflite under a stable name.
SRC="$TRAIN_DIR/tflite_stream_state_internal_quant/stream_state_internal_quant.tflite"
[ -f "$SRC" ] || die "expected model not found: $SRC"
ensure_dir "$RUNS"
cp -f "$SRC" "$RUNS/$MODEL_NAME.tflite"
ok "exported $RUNS/$MODEL_NAME.tflite"
log "flash: esptool.py --chip esp32p4 -p <PORT> -b 921600 write_flash <model_offset> $RUNS/$MODEL_NAME.tflite"
