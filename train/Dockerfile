# GPU training image for the router LoRA — a build tool, never a service.
#
# NOT referenced by docker-compose.yml / docker-compose-gpu.yml: the deployment
# never trains anything. It is built and run through `train/docker-compose.yml`
# (`./train/train.sh`), which mounts the generated corpus read-only and keeps the
# Hugging Face cache in a volume so the 540 MB checkpoint downloads once.
#
#   docker compose -f train/docker-compose.yml run --rm check     # no GPU needed
#   docker compose -f train/docker-compose.yml run --rm train
#
# The two ARGs are the escape hatch: a host whose driver is too old for CUDA 12.1
# needs BOTH moved together (a CUDA 12.4 base with the cu124 wheel index, etc.),
# because torch's wheels are built per CUDA version.
ARG CUDA_IMAGE=nvidia/cuda:12.1.1-cudnn8-runtime-ubuntu22.04
ARG TORCH_INDEX=https://download.pytorch.org/whl/cu121

FROM ${CUDA_IMAGE}

# HF_HOME holds the checkpoint and the tokenizer: docker-compose mounts it as a
# volume, so a rebuilt image never downloads the 540 MB model again.
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    TOKENIZERS_PARALLELISM=false \
    HF_HOME=/cache/huggingface

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        python3 \
        python3-pip \
        python3-dev \
        git \
    && rm -rf /var/lib/apt/lists/*

# torch first, from the CUDA wheel index that matches the base image.
ARG TORCH_INDEX
RUN python3 -m pip install --no-cache-dir --upgrade pip \
    && python3 -m pip install --no-cache-dir --index-url "${TORCH_INDEX}" torch

# The training stack. `unsloth` is deliberately absent: the script only needs
# transformers + peft + trl, and unsloth pins its own torch (see the README for
# using it as an accelerator instead).
RUN python3 -m pip install --no-cache-dir \
        "transformers>=4.57" \
        "peft>=0.13" \
        "trl>=0.12" \
        "datasets>=3" \
        "accelerate>=0.34" \
        sentencepiece \
        protobuf \
        safetensors

WORKDIR /work
COPY train_router.py /work/train_router.py

# `/work/dataset` (read-only) and `/work/out` are mounted by compose.
ENTRYPOINT ["python3", "/work/train_router.py"]
CMD []