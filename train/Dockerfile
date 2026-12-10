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
# WHY CUDA 12.8: `transformers` (4.57 line, the one the FunctionGemma checkpoint
# was exported with) requires **torch >= 2.6**, and — more importantly — a modern
# GPU is a Blackwell card (RTX 50xx = compute capability **sm_120**). The cu121
# and cu126 wheel indexes stop at sm_90, so every CUDA op fails with "no kernel
# image is available for execution on the device" (seen from peft, far from the
# real cause). Blackwell kernels exist from the `cu128` builds. The base is the
# plain `-runtime` image: torch's wheels pull `nvidia-cudnn-cu12` from PyPI, so a
# `-cudnn-` base would only add weight and a second cuDNN to disagree with.
ARG CUDA_IMAGE=nvidia/cuda:12.8.1-runtime-ubuntu22.04
ARG TORCH_INDEX=https://download.pytorch.org/whl/cu128
# Version range of the CUDA-specific torch build. Pinned to one minor because the
# *plain* PyPI wheel (a different CUDA build) must never win the resolve.
ARG TORCH_VERSION=>=2.7,<2.8

FROM ${CUDA_IMAGE}

# PYTORCH_CUDA_ALLOC_CONF: a 7.5 GiB card fragments quickly while the LoRA
# matrices grow. This is the allocator setting PyTorch's own OOM message
# recommends, and it costs nothing.
# HF_HOME holds the checkpoint and the tokenizer: docker-compose mounts it as a
# volume, so a rebuilt image never downloads the 540 MB model again.
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    TOKENIZERS_PARALLELISM=false \
    PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True \
    HF_HOME=/cache/huggingface

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        python3 \
        python3-pip \
        python3-dev \
        git \
    && rm -rf /var/lib/apt/lists/*

# torch ALONE, from the CUDA wheel index and nowhere else: with PyPI in the
# resolve, pip happily installs the plain wheel (a different CUDA build) for the
# same version number — which is how a cu126 build ended up on a Blackwell card.
ARG TORCH_INDEX
ARG TORCH_VERSION
RUN python3 -m pip install --no-cache-dir --upgrade pip \
    && python3 -m pip install --no-cache-dir \
        --index-url "${TORCH_INDEX}" \
        "torch${TORCH_VERSION}"

# The rest from PyPI. torch is already installed and satisfies their floors, so
# nothing here can silently replace the CUDA-specific build.
#
# Upper bounds exist because a *new major* of transformers is what broke the
# first build of this image. `unsloth` is deliberately absent: the script only
# needs transformers + peft, and unsloth pins its own torch (the README names it
# as an accelerator instead). `trl` is absent too: the trainer is
# `transformers.Trainer` with an explicit collator, because trl's own bookkeeping
# broke the answer-only logits (see train_router.py).
RUN python3 -m pip install --no-cache-dir \
        "transformers>=4.57,<5" \
        "peft>=0.13,<1" \
        "datasets>=3,<4" \
        "accelerate>=1.0,<2" \
        sentencepiece \
        protobuf \
        safetensors

# Fail the BUILD, not the run, if the stack is inconsistent — and print the
# kernels the build actually carries, so `sm_120` (or its absence) is visible in
# the build log instead of at the first CUDA op. A torch `transformers` refuses
# turns every later error into something that looks like a model bug
# (`NameError: name 'nn' is not defined`).
RUN python3 -c "import torch, transformers; from transformers.utils import is_torch_available; print('torch', torch.__version__, '| cuda', torch.version.cuda, '| transformers', transformers.__version__); print('kernels', ', '.join(torch.cuda.get_arch_list()) or '(none)'); assert is_torch_available(), 'transformers cannot see torch: the torch/transformers pins disagree'"

WORKDIR /work
COPY train_router.py /work/train_router.py

# `/work/dataset` (read-only) and `/work/out` are mounted by compose.
ENTRYPOINT ["python3", "/work/train_router.py"]
CMD []