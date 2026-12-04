# wakeword — "Hey Charlie" training pipeline (ESP32-P4 echo-cook)

Self-contained, scripted, resumable pipeline that produces the wake-word model
(`hey_charlie.tflite`) for the echo-cook firmware. Phase 1 uses **TTS-only French
positives**; negatives combine French speech with the canonical English/noise sets.

The whole directory is bind-mounted at `/work` inside the training image, so
`data/` and `runs/` persist on the host and script edits need no image rebuild.

## Quickstart (Linux + Docker + NVIDIA)

```bash
cd wakeword
make image      # build kws:cu128
make all        # fetch -> french-negatives -> background -> positives -> augment -> train(+export)
```

Result: `runs/hey_charlie.tflite`, flashed into the firmware's `model` partition
(see `../docs/wake-word-training.md` §7.3).

## Stages

| Target | Script | Output |
| --- | --- | --- |
| `fetch` | `scripts/fetch_negatives.sh` | `data/negative_features/` (canonical EN/noise) |
| `french-negatives` | `scripts/fetch_french_negatives.py` | `data/french_speech/` (MLS / VoxPopuli / FLEURS) |
| `background` | `scripts/fetch_background.sh` | `data/background/`, `data/rir/` (MUSAN / openSLR28; ESC-50 opt-in) |
| `positives` | `scripts/generate_positives.sh` | `data/positives_raw/` (French Piper TTS) |
| `augment` | `scripts/augment_positives.sh` | `data/positives_augmented/` (16 kHz) |
| `features` / `train` | `scripts/run_pipeline.sh` | `data/features/`, `runs/`, `runs/hey_charlie.tflite` |
| `config` | `config/build_training_config.py` | `runs/training_parameters.yaml` |
| `check-config` | `config/build_training_config.py --validate` | validates the config against `FeatureHandler` |
| `inspect-model` | `scripts/inspect_model.py` | prints the trained tflite's input/output tensor shapes |

> **Note:** microWakeWord exports a **streaming** model (input `[1, stride, 40, 1]` with
> internal state), which the current `echo_wakeword` firmware engine does not yet accept.
> Run `make inspect-model` and see `../docs/wake-word-firmware-rework.md`.

## Tunables (env)

`POS_PER_TEXT_VOICE`, `POS_SAMPLES`, `HOLDOUT_VOICE`, `INCLUDE_ESC50`, `TRAIN_DIR`,
`MODEL_NAME`. See `../docs/wake-word-training.md` §0.5.

`data/` and `runs/` are gitignored. The Docker build context is this directory
only (no firmware tree).
