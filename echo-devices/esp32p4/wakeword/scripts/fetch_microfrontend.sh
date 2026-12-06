#!/usr/bin/env bash
# Vendor the TFLite-Micro audio frontend (the exact feature extractor microWakeWord
# trains against) into the firmware tree so the on-device features match training.
#
# Source: rhasspy/pymicro-features (Apache-2.0), which vendors
#   tensorflow/lite/experimental/microfrontend/lib/  +  kissfft/
# This is a ONE-TIME host step (needs network once); the fetched files are committed,
# so firmware builds stay offline. It replaces tflite_engine.cpp's placeholder frontend.
#
# Run from anywhere:
#   wakeword/scripts/fetch_microfrontend.sh
set -euo pipefail

REPO="${MICROFEATURES_REPO:-rhasspy/pymicro-features}"
REF="${MICROFEATURES_REF:-main}"
BASE="https://raw.githubusercontent.com/${REPO}/${REF}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="${REPO_ROOT}/components/echo_wakeword/engines/microfrontend"

MC="tensorflow/lite/experimental/microfrontend/lib"
FILES=(
    "${MC}/bits.h"
    "${MC}/fft.h"                       "${MC}/fft.cc"
    "${MC}/fft_util.h"                  "${MC}/fft_util.cc"
    "${MC}/filterbank.h"                "${MC}/filterbank.cc"
    "${MC}/filterbank_util.h"           "${MC}/filterbank_util.cc"
    "${MC}/frontend.h"                  "${MC}/frontend.cc"
    "${MC}/frontend_util.h"             "${MC}/frontend_util.cc"
    "${MC}/log_lut.h"                   "${MC}/log_lut.cc"
    "${MC}/log_scale.h"                 "${MC}/log_scale.cc"
    "${MC}/log_scale_util.h"            "${MC}/log_scale_util.cc"
    "${MC}/noise_reduction.h"           "${MC}/noise_reduction.cc"
    "${MC}/noise_reduction_util.h"      "${MC}/noise_reduction_util.cc"
    "${MC}/pcan_gain_control.h"         "${MC}/pcan_gain_control.cc"
    "${MC}/pcan_gain_control_util.h"    "${MC}/pcan_gain_control_util.cc"
    "${MC}/window.h"                    "${MC}/window.cc"
    "${MC}/window_util.h"               "${MC}/window_util.cc"
    # kissfft fixed-16 namespace wrapper (fft.cc calls kissfft_fixed16::kiss_fftr).
    # kiss_fft_int16.cc #includes the raw kissfft sources below, so the frontend
    # compiles the wrapper rather than the raw files directly.
    "${MC}/kiss_fft_common.h"
    "${MC}/kiss_fft_int16.h"            "${MC}/kiss_fft_int16.cc"
    "kissfft/_kiss_fft_guts.h"
    "kissfft/kiss_fft.h"                "kissfft/kiss_fft.cc"
    "kissfft/tools/kiss_fftr.h"         "kissfft/tools/kiss_fftr.cc"
)

echo "[microfrontend] vendoring ${REPO}@${REF} -> ${DEST}"
for f in "${FILES[@]}"; do
    out="${DEST}/${f}"
    mkdir -p "$(dirname "$out")"
    if curl -fsSL --retry 3 "${BASE}/${f}" -o "$out"; then
        echo "  ok   ${f}"
    else
        echo "  FAIL ${f}" >&2
        exit 1
    fi
done
curl -fsSL --retry 3 "${BASE}/LICENSE" -o "${DEST}/LICENSE" || true

# kissfft/tools/kiss_fftr.cc includes "_kiss_fft_guts.h" by bare name. esp-tflite-micro
# (a dependency of the wake-word engine) also exports its own third_party/kissfft/
# _kiss_fft_guts.h on the include path, guarded by a DIFFERENT macro; if that copy is
# found here the fixed-16 wrapper pulls in two guts headers inside namespace
# kissfft_fixed16 -> "redefinition of 'struct kissfft_fixed16::kiss_fft_state'".
# Pin the include to the sibling vendored copy so both kiss_fft.cc and kiss_fftr.cc use it.
sed -i 's|^#include "_kiss_fft_guts.h"$|#include "../_kiss_fft_guts.h"|' \
    "${DEST}/kissfft/tools/kiss_fftr.cc"

echo "[microfrontend] done: $(find "$DEST" -name '*.cc' | wc -l | tr -d ' ') .cc files"
