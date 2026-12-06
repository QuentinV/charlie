# "Hey Charlie" (FR) KWS training image — ESP32-P4 echo-cook
#
# Pinned toolchain so a rerun months later reproduces the same model:
#   CUDA 12.8 + cuDNN 9  -> required for RTX 5060 (Blackwell, sm_120)
#   PyTorch cu128 wheels -> only build with sm_120 kernels
#   TF 2.18 [and-cuda]   -> CUDA 12.x build, bundles cuDNN 9
#   microWakeWord        -> cloned at build time, baked into the image
#   Piper (fr_FR voices) -> French TTS positives + augmentation impulses
#
# Phase 1 is TTS-only: positives are French Piper TTS, negatives are the
# canonical microWakeWord feature sets (downloaded by scripts/fetch_negatives.sh).
#
# Build:  docker build -t kws:cu128 wakeword   (from the repo root; context = wakeword/)
# Run:    see docs/wake-word-training.md section 2.3 (or: make image)
FROM nvidia/cuda:12.8.1-cudnn-devel-ubuntu24.04

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_NO_CACHE_DIR=1 \
    PYTHONUNBUFFERED=1 \
    HF_HUB_ENABLE_HF_TRANSFER=0

# espeak-ng backs Piper's French grapheme->phoneme conversion; unzip/wget fetch
# the pregenerated negative feature sets.
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3.12 python3.12-venv python3.12-dev python3-pip \
        build-essential git curl wget unzip make cmake pkg-config \
        ffmpeg libsndfile1 sox espeak-ng \
        libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# PyTorch for Blackwell: sm_120 kernels only exist in the cu128 wheels.
# torchcodec (datasets' audio backend) is ABI-locked to torch -> same index.
RUN python3.12 -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
RUN pip install --upgrade pip \
 && pip install torch torchaudio torchcodec --index-url https://download.pytorch.org/whl/cu128

# TensorFlow 2.18+ ships CUDA 12.x builds; the and-cuda extra bundles cuDNN 9.
RUN pip install "tensorflow[and-cuda]==2.18.*"

# tensorflow[and-cuda] pins a CUDA-12.5-lineage nvidia-nccl-cu12 that predates the
# ncclCommShrink symbol required by the torch cu128 wheels -> `import torch` fails
# with "undefined symbol: ncclCommShrink". Reinstall the newest NCCL: torch embeds
# it at import, while TF only uses NCCL for collectives (not at import).
RUN pip install --upgrade "nvidia-nccl-cu12"

# microWakeWord: streaming KWS pipeline used by ESPHome voice satellites.
# Installed from source: the repo ships pyproject.toml + setup.py (no requirements.txt).
RUN git clone https://github.com/kahrendt/microWakeWord.git /opt/microWakeWord \
 && pip install -e /opt/microWakeWord \
 && pip install "pyarrow<=24.0.0"   # apache/arrow#45214: datasets' fix is gated to <=24.0.0

# Piper sample generator (French TTS positives). The PyPI wheel omits the top-level
# `piper_train` package (upstream bug rhasspy/piper-sample-generator#20; fix PR #21
# unmerged), so install from the git repo and expose it via PYTHONPATH. We do NOT
# `pip install piper-sample-generator`, which would also force its
# `audiomentations==0.33.0` pin and downgrade the version microWakeWord needs.
RUN git clone https://github.com/rhasspy/piper-sample-generator.git /opt/piper-sample-generator \
 && pip install "piper-tts==1.3.0" webrtcvad huggingface_hub soundfile
ENV PYTHONPATH=/opt/piper-sample-generator

# French Piper voices used for the TTS positives. Both the .onnx and the
# matching .onnx.json (config) are needed. Layout mirrors the HF repo:
#   fr/fr_FR/<name>/<quality>/fr_FR-<name>-<quality>.onnx
ARG PIPER_VOICES_DIR=/opt/piper-voices
ENV PIPER_VOICES_DIR=${PIPER_VOICES_DIR}
RUN mkdir -p ${PIPER_VOICES_DIR} && cd ${PIPER_VOICES_DIR} \
 && for v in "siwis/medium" "upmc/medium" "tom/medium" "gilles/low" "mls/medium" "mls_1840/low"; do \
        name="$(dirname "$v")"; q="$(basename "$v")"; \
        base="fr_FR-${name}-${q}"; \
        url="https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR/${name}/${q}/${base}"; \
        wget -q -O "${base}.onnx"      "${url}.onnx?download=true" \
          || echo "WARN: failed to fetch ${base}.onnx"; \
        wget -q -O "${base}.onnx.json" "${url}.onnx.json?download=true" \
          || echo "WARN: failed to fetch ${base}.onnx.json"; \
    done \
 && ls -1 ${PIPER_VOICES_DIR}

# The whole wakeword/ directory is bind-mounted at /work by the Makefile.
WORKDIR /work

# Fail the build early if the GPU stack is broken at import time
RUN python -c "import torch; print('torch', torch.__version__)" \
 && python -c "import tensorflow as tf; print('tf', tf.__version__)" \
 && python -c "import microwakeword; print('microwakeword ok')" \
 && python -c "import piper_sample_generator; print('piper-sample-generator ok')" \
 && python -c "from piper_train.vits import commons; print('piper_train ok')"
