# GPU training image for the router LoRA — a build tool, never a service.
#
# NOT referenced by docker-compose.yml / docker-compose-gpu.yml: the deployment
# never trains anything. It is built and run through `train/docker-compose.yml`
# (`./train/train.sh` / `.\train\train.ps1`), which mounts the generated corpus
# read-only and keeps the Hugging Face cache in a volume.
#
#   docker compose -f train/docker-compose.yml run --rm check     # no GPU needed
#   docker compose -f train/docker-compose.yml run --rm train
#
# WHY CUDA 12.4 (and no cuDNN): `transformers` (4.57 line, the one the
# FunctionGemma checkpoint was exported with) requires **torch >= 2.6**, and the
# cu121 wheel index stops at 2.5.1 — that combination silently disables torch
# inside transformers and the training run dies with
# `NameError: name 'nn' is not defined`. The plain `-runtime` base is enough:
# torch's cu124 wheels pull `nvidia-cudnn-cu12` from PyPI, so a `-cudnn-` base
# would only add weight and a second cuDNN to disagree with. Both ARGs move
# together, and the build asserts the pair is consistent (see the last RUN).
ARG CUDA_IMAGE=nvidia/cuda:12.4.1-runtime-ubuntu22.04
ARG TORCH_INDEX=https://download.pytorch.org/whl/cu124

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

# One resolve for the whole stack: torch comes from the CUDA wheel index, the
# rest from PyPI (`--extra-index-url`), so pip sees both and cannot install a
# torch its dependants reject. Upper bounds exist because a *new major* of
# transformers is what broke the first build of this image.
#
# `unsloth` is deliberately absent: the script only needs transformers + peft +
# trl, and unsloth pins its own torch (the README names it as an accelerator
# instead).
ARG TORCH_INDEX
RUN python3 -m pip install --no-cache-dir --upgrade pip \
    && python3 -m pip install --no-cache-dir \
        --index-url "${TORCH_INDEX}" \
        --extra-index-url https://pypi.org/simple \
        "torch>=2.6,<2.8" \
        "transformers>=4.57,<5" \
        "peft>=0.13,<1" \
        "trl>=0.12,<1" \
        "datasets>=3,<4" \
        "accelerate>=1.0,<2" \
        sentencepiece \
        protobuf \
        safetensors

# Fail the BUILD, not the run, if the stack is inconsistent. A torch that
# transformers refuses to use turns every later error into something that looks
# like a model bug (`nn` is not defined) — this is the check that would have
# caught it.
RUN python3 -c "import torch, transformers; from transformers.utils import is_torch_available; print('torch', torch.__version__, '| cuda', torch.version.cuda, '| transformers', transformers.__version__); assert is_torch_available(), 'transformers cannot see torch: the torch/transformers pins disagree'"

WORKDIR /work
COPY train_router.py /work/train_router.py

# `/work/dataset` (read-only) and `/work/out` are mounted by compose.
ENTRYPOINT ["python3", "/work/train_router.py"]
CMD []