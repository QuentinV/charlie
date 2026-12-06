# Firmware rework: run a microWakeWord *streaming* model on the ESP32-P4

The `make train` pipeline produces a **microWakeWord streaming** model
(`runs/hey_charlie.tflite`). The current `echo_wakeword` engine
(`components/echo_wakeword/engines/tflite_engine.cpp`) was written for a
**non-streaming 40×40** model, so the two do not match. This document is the
concrete plan to bridge them. (Run `make inspect-model` in `wakeword/` to print the
actual tensor shapes of your trained model.)

## Confirmed model I/O (trained model)

```
input :  'serving_default_inputs:0'     [1, 3, 40]  int8    (120 elements)
output:  'StatefulPartitionedCall_1:0'  [1, 1]      uint8
```

So `stride = 3`, 40 mel bins, internal state carried in TFLite resource variables.

## Status

- **Stage 1 — engine loads and runs the streaming model: DONE** (`engines/tflite_engine.cpp`):
  op resolver extended with the resource-variable + streaming ops, `MicroAllocator` +
  `MicroResourceVariables` over a variable arena, `stride` cadence (one slice per 10 ms hop,
  `Invoke()` per `stride`), and `validate_io()` accepts `[1, stride, 40]`.
- **Stage 2 — real audio frontend: DONE.** `tflite_engine.cpp` now uses the vendored
  TFLite-Micro microfrontend (window 30 ms / step 10 ms, 40 channels, PCAN + noise reduction
  + log scale) through `frontend_init()` / `frontend_slice()`, configured identically to
  microWakeWord's `pymicro-features` wrapper, and scales uint16 → float by `1/25.6`
  (`WW_FEATURE_SCALE = 0.0390625`) exactly as training does. Sources are vendored by
  `wakeword/scripts/fetch_microfrontend.sh` (run once, then commit).
- **Stage 3 — hardware validation on the P4: TODO (yours).**

## The mismatch (verified)

| | microWakeWord streaming model | current `tflite_engine.cpp` |
| --- | --- | --- |
| Input tensor | `[1, stride, 40, 1]` ≈ `[1, 3, 40, 1]` = **120** int8 | `…` expects **1600** (`40 × 40 × 1`) |
| State | internal state tensors (`VarHandle`/`ReadVariable`/`AssignVariable`/`CallOnce`) | none |
| Ops | + `StridedSlice, Concatenation, Quantize, SplitV, Pack, Pad` | only Conv/Depthwise/FC/Reshape/Softmax/Logistic/Add/Mul/Mean/MaxPool/AvgPool/Relu |
| Cadence | one **40‑bin slice per 10 ms**, invoke every `stride` slices | one 40‑frame window per 10 ms hop |
| Features | TF microfrontend (30 ms window, PCAN, noise reduction, AGC; `uint16 × 0.0390625`) | custom Hann+FFT+mel-log |

Sources: microWakeWord `modes.get_input_data_shape` (streaming → `(stride, 40)`) and
ESPHome `micro_wake_word` (`streaming_model.cpp` feeds one `PREPROCESSOR_FEATURE_SIZE`
slice per call, accumulates `current_stride_step_`, registers the streaming ops, and
allocates `MicroResourceVariables`).

Result on device today: `validate_io()` fails at init with
`input has 120 elements, expected 1600 (40x40x1)`.

## Target contract

Keep the existing engine interface but drive it in **microWakeWord cadence**:

- `echo_wakeword_feed()` already hands `score()` a 40 ms window every 10 ms. In the
  engine, per call compute **one** microfrontend slice from the newest 30 ms, push it
  into a `stride`‑deep ring, and `Invoke()` once the ring is full; return the model's
  probability (otherwise return the last value). The 10 ms hop already matches the
  streaming step, so `echo_wakeword.cpp` needs little or no change.

## Work items

1. **Feature frontend (the hard part).** Reimplement the TF microfrontend exactly:
   16 kHz, 30 ms window, 10 ms step, 40 channels, `lower_band_limit=125`,
   `upper_band_limit=7500`, `enable_pcan=True`, `min_signal_remaining=0.05`,
   `out_scale=1`, `out_type=uint16`, then `× 0.0390625` → float (or quantise straight
   to the model's int8 `scale`/`zero_point`). Reuse `pymicro-features`' C++ sources or
   ESPHome's `micro_features_generator.*` port. Replace `build_hann/build_mel_bank/
   push_feature_frame` in `tflite_engine.cpp`.
2. **Op resolver + resource variables.** Use a `MicroMutableOpResolver` with the
   streaming op set (above) and a `MicroResourceVariables` backed by a small variable
   arena (ESPHome uses 1024 B / 20 vars). Register `CallOnce` etc.
3. **`validate_io()`** — stop requiring 1600 elements; accept `[1, stride, 40, 1]`,
   read `stride` from `input->dims`, and assert `dims[2] == 40`.
4. **Arenas.** Tensor arena (PSRAM preferred, size from a probe or a Kconfig value) +
   variable arena (internal RAM). Update `engine_init()` allocation.
5. **Policy layer (`echo_wakeword.cpp`).** Keep threshold/smoothing/cooldown. Optionally
   add a "warm-up" (ESPHome waits `MIN_SLICES_BEFORE_DETECTION = 100` ≈ 1 s) before
   reporting, and expose the sliding-window average if you want to mirror ESPHome.
6. **Kconfig / names.** `WW_MEL_FRAMES`, `WW_ARENA_BYTES` etc. change meaning; add a
   `CONFIG_ECHO_WAKEWORD_STRIDE` (or read from the model).
7. **Docs.** Correct the "40×40" claims in `components/echo_wakeword/engines/README.md`
   and `docs/wake-word-training.md` §0.5/§4/§7.

## Verification

- `make inspect-model` (this repo) → confirm input `[1, N, 40, 1]` and note `N` (= stride).
- On device: `echo_wakeword_init()` logs `model IO ok: …`; then watch the per-window
  score log while saying "dis charlie".
- Optional host check: feed a WAV through `pymicro-features` and the tflite to compare
  probabilities against the ESPHome reference.

## Blast radius / effort

- Mostly `components/echo_wakeword/engines/tflite_engine.cpp` (frontend + interpreter +
  IO) and `components/echo_wakeword/CMakeLists.txt` (already pulls esp-dsp; the
  microfrontend needs no FFT component).
- The policy layer (`echo_wakeword.cpp`) and the `echo_wakeword_engine_t` contract stay;
  this is an **engine swap**, not a rewrite of the component's public API.
- Needs hardware validation on the P4 (cannot be verified in the training repo).
