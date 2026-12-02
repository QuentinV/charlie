#!/usr/bin/env python3
"""Generate training_parameters.yaml for the French "Hey Charlie" wake word.

This is the single place that defines the microWakeWord training config schema.
The `features` list maps 1:1 onto microWakeWord's FeatureHandler providers:

    type                mmap (precomputed mmap_ninja spectrogram features)
    features_dir        directory holding the feature set
    sampling_weight     oversampling weight for the training split
    penalty_weight      loss weight for wrong predictions from this provider
    truth               True = wake word (positive class), False = negative
    truncation_strategy truncate_start (short positives) | random (long negatives)

Because the exact schema tracks the installed microWakeWord version, pass
--validate to have this script import FeatureHandler and confirm the generated
file is accepted. If validation fails, align the schema here with
/opt/microWakeWord/notebooks/basic_training_notebook.ipynb.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import yaml


def log(msg: str) -> None:
    print(f"[kws] {msg}", flush=True)


def positive_entry(features_dir: Path, sampling_weight: float) -> dict:
    return {
        "type": "mmap",
        "features_dir": str(features_dir.resolve()),
        "sampling_weight": float(sampling_weight),
        "penalty_weight": 1.0,
        "truth": True,
        "truncation_strategy": "truncate_start",
    }


def negative_entry(features_dir: Path, sampling_weight: float) -> dict:
    return {
        "type": "mmap",
        "features_dir": str(features_dir.resolve()),
        "sampling_weight": float(sampling_weight),
        "penalty_weight": 1.0,
        "truth": False,
        "truncation_strategy": "random",
    }


def build_features(args) -> list:
    features = []

    pos = Path(args.features_root) / "positives"
    if pos.is_dir():
        features.append(positive_entry(pos, args.positive_weight))
    else:
        log(f"WARN: positives features missing: {pos} (run prepare_features.py)")

    # French speech negatives: highest-value negatives, because the wake phrase
    # is French, so the riskiest false-accepts are French words/speech.
    fr = Path(args.features_root) / "french_speech"
    if fr.is_dir():
        features.append(negative_entry(fr, args.french_weight))
    else:
        log(f"WARN: French negative features missing: {fr} "
            "(run fetch_french_negatives.py)")

    # Training negatives: the 10 ms-step sets (they match window_step_ms above).
    # The *_background sets are the ambient validation/testing sets microWakeWord
    # uses for FAPH estimation; reference them via whatever config keys your
    # microWakeWord version expects if you also want them in the training mix.
    negatives = [
        ("speech", args.speech_weight),
        ("no_speech", args.nospeech_weight),
        ("dinner_party", args.dinner_weight),
    ]
    for name, weight in negatives:
        d = Path(args.negatives_root) / name
        if d.is_dir():
            features.append(negative_entry(d, weight))
        else:
            log(f"WARN: negative feature set missing: {d}")
    return features


def build_config(args) -> dict:
    return {
        "window_step_ms": args.window_step_ms,
        "train_dir": str(Path(args.train_dir).resolve()),
        "features": build_features(args),
        "batch_size": args.batch_size,
        "minimization_metric": None,
        "maximization_metric": "average_viable_recall",
        "target_minimization": args.target_minimization,
    }


def validate(config: dict) -> None:
    try:
        from microwakeword.data import FeatureHandler  # type: ignore
    except Exception as exc:  # pragma: no cover - defensive
        log(f"WARN: cannot import FeatureHandler ({exc}); skipping validation")
        return
    try:
        FeatureHandler(config)
    except Exception as exc:
        log("ERROR: FeatureHandler rejected the generated config: "
            f"{type(exc).__name__}: {exc}")
        log("Align the 'features' schema in this script with the installed "
            "microWakeWord (see /opt/microWakeWord/notebooks/basic_training_notebook.ipynb).")
        raise SystemExit(2)
    log("OK: config accepted by FeatureHandler")


def main() -> int:
    p = argparse.ArgumentParser(description="Build training_parameters.yaml")
    p.add_argument("--features-root", default="/work/data/features")
    p.add_argument("--negatives-root", default="/work/data/negative_features")
    p.add_argument("--train-dir", default="/work/runs/hey_charlie")
    p.add_argument("--output", default="/work/runs/training_parameters.yaml")
    p.add_argument("--window-step-ms", type=int, default=10)
    p.add_argument("--batch-size", type=int, default=128)
    p.add_argument("--target-minimization", type=float, default=0.9)
    p.add_argument("--positive-weight", type=float, default=2.0)
    p.add_argument("--french-weight", type=float, default=10.0)
    p.add_argument("--speech-weight", type=float, default=10.0)
    p.add_argument("--nospeech-weight", type=float, default=10.0)
    p.add_argument("--dinner-weight", type=float, default=5.0)
    p.add_argument("--validate", action="store_true")
    args = p.parse_args()

    config = build_config(args)
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", encoding="utf-8") as fh:
        yaml.safe_dump(config, fh, sort_keys=False)
    log(f"wrote {out}")
    log(f"features: {len(config['features'])} providers "
        f"({sum(1 for x in config['features'] if x['truth'])} positive)")

    if args.validate:
        validate(config)
    return 0


if __name__ == "__main__":
    sys.exit(main())
