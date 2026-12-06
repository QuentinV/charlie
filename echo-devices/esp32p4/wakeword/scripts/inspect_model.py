#!/usr/bin/env python3
"""Print the I/O tensor shapes of a microWakeWord tflite model.

microWakeWord exports a *streaming* model: the input is (stride, 40) with the
model carrying internal state, not the (spectrogram_length, 40) non-streaming
shape. This helper confirms what a trained model actually exposes so the
firmware engine can be matched to it.

Usage (inside the container, from /work):
    python scripts/inspect_model.py runs/hey_charlie.tflite
"""

from __future__ import annotations

import sys


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(__doc__)
        return 2
    path = argv[1]

    try:
        from ai_edge_litert.interpreter import Interpreter
    except Exception:
        from tensorflow.lite.python.interpreter import Interpreter  # type: ignore

    interp = Interpreter(model_path=path)
    interp.allocate_tensors()

    print(f"model: {path}")
    for d in interp.get_input_details():
        print(f"  input  idx={d['index']} name={d['name']!r} "
              f"shape={list(d['shape'])} dtype={d['dtype'].__name__} "
              f"elements={int(__import__('numpy').prod(d['shape']))}")
    for d in interp.get_output_details():
        print(f"  output idx={d['index']} name={d['name']!r} "
              f"shape={list(d['shape'])} dtype={d['dtype'].__name__}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
