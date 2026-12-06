#!/usr/bin/env python3
"""Live host test for the trained "Hey Charlie" streaming model.

Runs the *same* TFLite model and the *same* audio frontend as the ESP32-P4
firmware, but on the laptop:

    laptop mic --> mono --> 16 kHz --> int16 --> 160-sample (10 ms) frames
        --> TFLite-Micro microfrontend (30 ms window / 10 ms step / 40 mel)
        --> streaming int8 model --> probability 0..1

This is a go/no-go check: if the wake word fires here but not on the board, the
model and features are correct and the bug is on the P4 side (model partition,
tensor arena, stride cadence, capture-task stack/timing). If it fails here too,
the model or its feature framing is wrong - no board round-trips needed.

Everything mirrors components/echo_wakeword/engines/tflite_engine.cpp
(frontend config, 1/25.6 feature scale, per-slice quantisation, one Invoke per
`stride` slices) and echo_wakeword.cpp (threshold + consecutive-window policy).
The firmware macros each constant comes from are noted inline.

Install (host, Python 3.9+; all have Windows wheels):

    python -m pip install ai-edge-litert pymicro-features sounddevice numpy scipy

Usage:

    # live microphone (defaults: repo-root hey_charlie.tflite, threshold 0.90)
    python wakeword/scripts/live_mic_test.py

    # list / pick a microphone, or force a capture rate
    python wakeword/scripts/live_mic_test.py --list-devices
    python wakeword/scripts/live_mic_test.py --device 3 --rate 48000

    # offline regression against a WAV file (any rate / channel count)
    python wakeword/scripts/live_mic_test.py --wav sample.wav
"""

from __future__ import annotations

import argparse
import sys
import time
from math import gcd
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly

# --- constants mirrored from the firmware ----------------------------------
# components/echo_wakeword/engines/tflite_engine.cpp
SAMPLE_RATE = 16000            # WW_SAMPLE_RATE_HZ
MEL_BINS = 40                  # WW_MEL_BINS (channels per slice)
HOP_SAMPLES = 160              # WW_FRONTEND_HOP_SAMPLES (10 ms @ 16 kHz)
# pymicro_features already multiplies by 0.0390625 (= WW_FEATURE_SCALE), so we
# do NOT scale again here - the values it returns are exactly what the engine
# writes into the input tensor.

# components/echo_wakeword/include/echo_wakeword.h
DEFAULT_THRESHOLD = 0.90       # ECHO_WAKEWORD_DEFAULT_THRESHOLD
DEFAULT_CONSECUTIVE = 2        # ECHO_WAKEWORD_CONFIG_DEFAULT().consecutive_windows

# Repo root is two levels up: <root>/wakeword/scripts/live_mic_test.py
DEFAULT_MODEL = Path(__file__).resolve().parents[2] / "hey_jarvis.tflite"


def eprint(*args) -> None:
    print(*args, file=sys.stderr, flush=True)


# ---------------------------------------------------------------------------
# Model
# ---------------------------------------------------------------------------

def load_interpreter(path: Path):
    """Load and allocate the streaming model, preferring LiteRT over TF."""
    try:
        from ai_edge_litert.interpreter import Interpreter  # type: ignore
    except Exception:
        try:
            from tensorflow.lite.python.interpreter import Interpreter  # type: ignore
        except Exception as exc:  # pragma: no cover
            eprint("No TFLite runtime found. Install one of:")
            eprint("    python -m pip install ai-edge-litert")
            eprint("    python -m pip install tensorflow")
            raise SystemExit(2) from exc

    interp = Interpreter(model_path=str(path))
    interp.allocate_tensors()
    return interp


def describe_model(interp, model_path: Path) -> dict:
    """Read the IO contract, exactly like validate_io() does on the device."""
    inp = interp.get_input_details()[0]
    out = interp.get_output_details()[0]

    in_shape = [int(d) for d in inp["shape"]]
    elements = int(np.prod(in_shape)) if in_shape else 0
    if elements % MEL_BINS != 0:
        raise SystemExit(f"Input tensor {in_shape} is not a multiple of {MEL_BINS} mel bins")
    stride = elements // MEL_BINS
    if stride < 1:
        raise SystemExit(f"Bad model stride {stride} from input shape {in_shape}")

    print(f"model: {model_path.name}")
    print(f"  input  idx={inp['index']} shape={in_shape} dtype={inp['dtype'].__name__} "
          f"elems={elements} quant={inp['quantization']}")
    print(f"  output idx={out['index']} shape={[int(d) for d in out['shape']]} "
          f"dtype={out['dtype'].__name__} quant={out['quantization']}")
    print(f"  -> stride={stride} mel_bins={MEL_BINS}")

    return {
        "in_index": inp["index"],
        "in_shape": tuple(in_shape),
        "in_dtype": inp["dtype"],
        "in_scale": float(inp["quantization"][0]),
        "in_zero": int(inp["quantization"][1]),
        "out_index": out["index"],
        "out_dtype": out["dtype"],
        "out_scale": float(out["quantization"][0]),
        "out_zero": int(out["quantization"][1]),
        "stride": stride,
    }


class Runner:
    """Streaming inference loop, mirroring engine_score() on the device."""

    def __init__(self, interp, io: dict) -> None:
        from pymicro_features import MicroFrontend  # same frontend as the firmware

        self._interp = interp
        self._io = io
        self._frontend = MicroFrontend()
        self._input = np.zeros(io["in_shape"], dtype=io["in_dtype"])
        self._flat = self._input.reshape(-1, MEL_BINS)
        self._slice_idx = 0

    def push(self, frame: np.ndarray) -> float | None:
        """Feed one 10 ms (160-sample int16) frame; return a score only once a
        full `stride` group has been consumed (like the firmware)."""
        feats = self._frontend.process_samples(frame.tobytes()).features
        if not feats:                      # frontend warm-up (~30 ms)
            return None

        f = np.asarray(feats[:MEL_BINS], dtype=np.float32)
        io = self._io
        if np.issubdtype(io["in_dtype"], np.integer) and io["in_scale"]:
            q = np.round(f / io["in_scale"]) + io["in_zero"]
            q = np.clip(q, -128, 127).astype(io["in_dtype"])
        else:
            q = f.astype(io["in_dtype"])
        self._flat[self._slice_idx] = q

        self._slice_idx += 1
        if self._slice_idx < io["stride"]:
            return None
        self._slice_idx = 0

        self._interp.set_tensor(io["in_index"], self._input)
        self._interp.invoke()
        raw = float(np.asarray(self._interp.get_tensor(io["out_index"])).reshape(-1)[0])
        if np.issubdtype(io["out_dtype"], np.integer) and io["out_scale"]:
            score = (raw - io["out_zero"]) * io["out_scale"]
        else:
            score = raw
        return max(0.0, min(1.0, score))


# ---------------------------------------------------------------------------
# Audio -> the exact 16 kHz mono int16 stream the P4 engine consumes
# ---------------------------------------------------------------------------

def to_int16_mono(data: np.ndarray) -> np.ndarray:
    if data.ndim > 1:
        data = data.mean(axis=1)
    if data.dtype == np.int16:
        return data
    if np.issubdtype(data.dtype, np.floating):
        peak = float(np.max(np.abs(data))) or 1.0
        if peak <= 1.5:
            data = data * 32767.0
        return np.clip(np.round(data), -32768, 32767).astype(np.int16)
    if data.dtype == np.int32:
        return (data >> 16).astype(np.int16)
    if data.dtype == np.uint8:
        return ((data.astype(np.int32) - 128) << 8).astype(np.int16)
    raise SystemExit(f"Unsupported sample dtype {data.dtype}")


def resample_to_16k(samples: np.ndarray, src_rate: int) -> np.ndarray:
    """Resample mono int16 to 16 kHz (passed through unchanged if already 16k)."""
    if int(src_rate) == SAMPLE_RATE:
        return samples
    g = gcd(SAMPLE_RATE, int(src_rate))
    up = SAMPLE_RATE // g
    down = int(src_rate) // g
    y = resample_poly(samples.astype(np.float32), up, down)
    return np.clip(np.round(y), -32768, 32767).astype(np.int16)


def iter_frames_16k(block16: np.ndarray):
    """Split a 16 kHz int16 block into 160-sample frames (drop any remainder)."""
    n = (len(block16) // HOP_SAMPLES) * HOP_SAMPLES
    return [block16[i:i + HOP_SAMPLES] for i in range(0, n, HOP_SAMPLES)]


# ---------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------

def frames_from_wav(path: Path):
    from scipy.io import wavfile

    rate, data = wavfile.read(str(path))
    data = to_int16_mono(np.asarray(data))
    data = resample_to_16k(data, int(rate))
    print(f"wav: {path.name} -> {len(data)} samples @16 kHz "
          f"({len(data) / SAMPLE_RATE:.2f} s)")
    for frame in iter_frames_16k(data):
        yield frame


def pick_mic_rate(sd, device, requested) -> int:
    if requested:
        return int(requested)
    try:
        sd.check_input_settings(device=device, channels=1, dtype="int16",
                                samplerate=SAMPLE_RATE)
        return SAMPLE_RATE
    except Exception:
        info = sd.query_devices(device, "input")
        return int(round(float(info["default_samplerate"])))


def frames_from_mic(device, requested_rate, seconds, interactive: bool):
    import sounddevice as sd

    rate = pick_mic_rate(sd, device, requested_rate)
    if rate != SAMPLE_RATE:
        eprint(f"mic native rate {rate} Hz != 16 kHz -> resampling (resample_poly)")

    # Pick a channel count the device accepts (prefer mono, downmix if not).
    channels = 1
    try:
        sd.check_input_settings(device=device, channels=1, dtype="int16", samplerate=rate)
    except Exception:
        channels = 2

    # Read in 30 ms blocks so resample_poly runs on a decent chunk; at rates
    # divisible by 100 each block maps to a whole number of 10 ms frames.
    block = max(HOP_SAMPLES, (rate // 100) * 3)

    print(f"mic: device={device if device is not None else 'default'} rate={rate} Hz "
          f"channels={channels} block={block} samples")
    if interactive:
        print('Listening... say "Hey Charlie". Press Ctrl-C to stop.\n')

    with sd.RawInputStream(samplerate=rate, blocksize=block, device=device,
                           channels=channels, dtype="int16") as stream:
        start = time.monotonic()
        while True:
            if seconds and (time.monotonic() - start) >= seconds:
                return
            raw, overflowed = stream.read(block)
            if overflowed:
                eprint("warning: input overflow")
            arr = np.frombuffer(raw, dtype=np.int16)
            if channels > 1:
                arr = arr.reshape(-1, channels).mean(axis=1).astype(np.int16)
            arr16 = resample_to_16k(arr, rate)
            for frame in iter_frames_16k(arr16):
                yield frame


# ---------------------------------------------------------------------------
# Live display
# ---------------------------------------------------------------------------

def run_live(runner: Runner, frames, threshold: float, consecutive: int) -> None:
    hot_run = 0
    peak = 0.0
    print(f"threshold {threshold:.2f}, {consecutive} consecutive windows to fire\n")
    try:
        for frame in frames:
            score = runner.push(frame)
            if score is None:
                continue
            peak = max(peak, score)
            hot_run = hot_run + 1 if score >= threshold else 0
            fired = hot_run >= consecutive
            if fired:
                hot_run = 0
            bar = "#" * int(score * 30)
            tag = "  >>> HEY CHARLIE <<<" if fired else ""
            print(f"\rscore {score:5.3f} |{bar:<30}| peak {peak:5.3f}{tag}",
                  end="", flush=True)
    except KeyboardInterrupt:
        pass
    finally:
        print(f"\npeak score this session: {peak:.3f}")


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

def main(argv: list[str]) -> int:
    p = argparse.ArgumentParser(description="Run the Hey Charlie model on the laptop")
    p.add_argument("--model", default=str(DEFAULT_MODEL), help="path to hey_charlie.tflite")
    p.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD)
    p.add_argument("--consecutive", type=int, default=DEFAULT_CONSECUTIVE)
    p.add_argument("--wav", help="run a WAV file instead of the microphone")
    p.add_argument("--device", type=int, default=None, help="sounddevice input index")
    p.add_argument("--rate", type=int, default=None, help="force mic capture rate")
    p.add_argument("--seconds", type=float, default=None, help="stop after N seconds")
    p.add_argument("--list-devices", action="store_true", help="list audio devices and exit")
    args = p.parse_args(argv)

    if args.list_devices:
        import sounddevice as sd

        print(sd.query_devices())
        return 0

    model_path = Path(args.model)
    if not model_path.is_file():
        eprint(f"model not found: {model_path}")
        return 2

    interp = load_interpreter(model_path)
    io = describe_model(interp, model_path)
    runner = Runner(interp, io)
    print()

    if args.wav:
        frames = frames_from_wav(Path(args.wav))
    else:
        frames = frames_from_mic(args.device, args.rate, args.seconds,
                                 interactive=sys.stdout.isatty())

    run_live(runner, frames, args.threshold, args.consecutive)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
