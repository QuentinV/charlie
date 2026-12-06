# French "Hey Charlie" wake-word pipeline (TTS-only Phase 1).
#
# Self-contained: the whole wakeword/ directory is bind-mounted at /work inside
# the training image, so data/, runs/, scripts/ and config/ are all visible and
# script edits take effect without rebuilding the image. Everything is resumable.
#
# Run from this directory (or: make -C wakeword <target>):
#   make image
#   make all            # fetch -> french-negatives -> background -> positives -> augment -> train(+export)
#
# See ../docs/wake-word-training.md ("Phase 1").

IMAGE ?= kws:cu128

# Absolute path of this Makefile's directory (works with -C or -f).
THIS_DIR := $(patsubst %/,%,$(dir $(abspath $(lastword $(MAKEFILE_LIST)))))

RUN = docker run --rm --gpus all --shm-size=4g \
	-e HF_TOKEN \
	-v "$(THIS_DIR):/work" \
	$(IMAGE)

.DEFAULT_GOAL := help
.PHONY: help image fetch french-negatives background positives augment features config check-config train export-model inspect-model all shell clean

help:
	@echo "French Hey Charlie wake-word pipeline (TTS-only Phase 1)"
	@echo ""
	@echo "  make image         build the kws training image (Dockerfile)"
	@echo "  make fetch         download canonical English/noise negative feature sets (~10 GB)"
	@echo "  make french-negatives  download French speech negatives (MLS/VoxPopuli/FLEURS)"
	@echo "  make background    download ambient background + RIRs (MUSAN, openSLR28; ESC-50 opt-in)"
	@echo "  make positives     generate French TTS positives with Piper"
	@echo "  make augment       augment positives (volume/RIR) + resample to 16 kHz"
	@echo "  make features      build spectrogram feature sets (mmap)"
	@echo "  make config        write runs/training_parameters.yaml"
	@echo "  make check-config  validate the config against microWakeWord FeatureHandler"
	@echo "  make train         prepare features + config + train + export (resumable)"
	@echo "  make export-model  copy the trained tflite to runs/hey_charlie.tflite"
	@echo "  make inspect-model print the trained tflite's input/output tensor shapes"
	@echo "  make all           fetch -> french-negatives -> background -> positives -> augment -> train"
	@echo "  make shell         interactive shell inside the image"
	@echo "  make clean         remove data/ and runs/ (DESTRUCTIVE)"

image:
	docker build -t $(IMAGE) "$(THIS_DIR)"

fetch:
	$(RUN) bash scripts/fetch_negatives.sh

french-negatives:
	$(RUN) python scripts/fetch_french_negatives.py

background:
	$(RUN) bash scripts/fetch_background.sh

positives:
	$(RUN) bash scripts/generate_positives.sh

augment:
	$(RUN) bash scripts/augment_positives.sh

features:
	$(RUN) python scripts/prepare_features.py

config:
	$(RUN) python config/build_training_config.py

check-config:
	$(RUN) python config/build_training_config.py --validate

train:
	$(RUN) bash scripts/run_pipeline.sh

export-model:
	cp -f "$(THIS_DIR)/runs/hey_charlie/tflite_stream_state_internal_quant/stream_state_internal_quant.tflite" "$(THIS_DIR)/runs/hey_charlie.tflite"
	@echo "exported $(THIS_DIR)/runs/hey_charlie.tflite"

inspect-model:
	$(RUN) python scripts/inspect_model.py runs/hey_charlie.tflite

all: fetch french-negatives background positives augment train

shell:
	docker run --rm -it --gpus all --shm-size=4g \
		-v "$(THIS_DIR):/work" \
		$(IMAGE) bash

clean:
	rm -rf "$(THIS_DIR)/data" "$(THIS_DIR)/runs"
