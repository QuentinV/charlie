# Vendored TFLite-Micro audio frontend (the feature extractor microWakeWord trains with).
# Populated once by wakeword/scripts/fetch_microfrontend.sh; committed so builds stay
# offline. Used by engines/tflite_engine.cpp for the on-device 40-channel log-mel features
# (window 30 ms / step 10 ms, PCAN + noise reduction + log scale) — identical to training.
#
# Provenance: rhasspy/pymicro-features (Apache-2.0), which vendors TensorFlow Lite Micro's
# tensorflow/lite/experimental/microfrontend/lib + kissfft. See LICENSE in this directory.
#
# If this directory is empty, run:
#     wakeword/scripts/fetch_microfrontend.sh
