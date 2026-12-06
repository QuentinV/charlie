#!/usr/bin/env python3
"""Download French speech corpora (negatives) as 16 kHz mono WAVs.

microWakeWord ships no pregenerated French feature sets, so the French negatives
are fetched here as raw audio and turned into features by prepare_features.py.

Sources (all public, not gated):
    MLS French    facebook/multilingual_librispeech : french : CC-BY-4.0
    VoxPopuli fr  facebook/voxpopuli                : fr     : CC0-1.0
    FLEURS fr     google/fleurs                     : fr_fr  : CC-BY-4.0

Output:
    data/french_speech/<source>/*.wav        training negatives (subsampled)
    data/french_speech_eval/<source>/*.wav   held-out French eval

Resumable: a source is skipped once its marker file exists.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

SOURCES = {
    "mls": {
        "repo": "facebook/multilingual_librispeech",
        "config": "french",
        "split": "train",
        "license": "CC-BY-4.0",
        "citation": "MLS: A Large-Scale Multilingual Dataset for Speech Research (Pratap et al., 2020)",
        "url": "https://huggingface.co/datasets/facebook/multilingual_librispeech",
    },
    "voxpopuli": {
        "repo": "facebook/voxpopuli",
        "config": "fr",
        "split": "train",
        "license": "CC0-1.0",
        "citation": "VoxPopuli (Wang et al., 2021)",
        "url": "https://huggingface.co/datasets/facebook/voxpopuli",
    },
    "fleurs": {
        "repo": "google/fleurs",
        "config": "fr_fr",
        "split": "train",
        "license": "CC-BY-4.0",
        "citation": "FLEURS (Conneau et al., 2022)",
        "url": "https://huggingface.co/datasets/google/fleurs",
    },
}


def log(msg: str) -> None:
    print(f"[kws] {msg}", flush=True)


def stream_source(name: str, out_dir: Path, hours: float) -> int:
    import numpy as np
    import soundfile as sf
    from datasets import Audio, load_dataset

    spec = SOURCES[name]
    budget_s = hours * 3600.0
    log(f"{name}: streaming {spec['repo']}/{spec['config']} (~{hours} h target)")
    ds = load_dataset(spec["repo"], spec["config"], split=spec["split"], streaming=True)
    ds = ds.cast_column("audio", Audio(sampling_rate=16000))

    out_dir.mkdir(parents=True, exist_ok=True)
    total = 0.0
    idx = 0
    for ex in ds:
        audio = ex.get("audio")
        if audio is None:
            continue
        # datasets 4.x returns a torchcodec AudioDecoder wrapper: [] works, .get() does not.
        arr = np.asarray(audio["array"], dtype=np.float32)
        sr = int(audio["sampling_rate"])
        if sr != 16000:
            import torch
            import torchaudio

            arr = torchaudio.functional.resample(
                torch.from_numpy(arr), orig_freq=sr, new_freq=16000
            ).numpy()
        dur = len(arr) / 16000.0
        sf.write(str(out_dir / f"{idx:07d}.wav"), arr, 16000, subtype="PCM_16")
        total += dur
        idx += 1
        if idx % 250 == 0:
            log(f"{name}: {idx} clips, {total / 3600.0:.2f} h")
        if total >= budget_s:
            break
    log(f"{name}: wrote {idx} clips ({total / 3600.0:.2f} h)")
    return idx


def write_attribution(out_dir: Path, used: list[str]) -> None:
    lines = [
        "# French negative corpora — attribution",
        "",
        "Audio downloaded by `wakeword/scripts/fetch_french_negatives.py`.",
        "Keep this file with any redistribution; licenses differ per corpus.",
        "",
    ]
    for name in used:
        spec = SOURCES[name]
        lines += [
            f"## {name}",
            f"- Source: {spec['url']}",
            f"- Config/split: {spec['config']} / {spec['split']}",
            f"- License: {spec['license']}",
            f"- Citation: {spec['citation']}",
            "",
        ]
    (out_dir / "ATTRIBUTION.md").write_text("\n".join(lines), encoding="utf-8")


def run_source(name: str, hours: float, out_root: Path, markers: Path) -> None:
    if hours <= 0:
        log(f"{name}: skipped (0 h requested)")
        return
    marker = markers / f"french_{name}.done"
    out_dir = out_root / name
    if marker.exists() and out_dir.is_dir() and any(out_dir.glob("*.wav")):
        log(f"{name}: already fetched ({out_dir})")
        return
    count = stream_source(name, out_dir, hours)
    if count == 0:
        log(f"WARN: {name} produced no clips")
        return
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(f"{count}\n", encoding="utf-8")


def main() -> int:
    p = argparse.ArgumentParser(description="Fetch French speech negatives")
    p.add_argument("--out-dir", default="/work/data/french_speech")
    p.add_argument("--eval-out-dir", default="/work/data/french_speech_eval")
    p.add_argument("--markers-dir", default="/work/data/.markers")
    p.add_argument("--mls-hours", type=float, default=20.0)
    p.add_argument("--voxpopuli-hours", type=float, default=10.0)
    p.add_argument("--fleurs-hours", type=float, default=0.5)
    args = p.parse_args()

    out_root = Path(args.out_dir)
    eval_root = Path(args.eval_out_dir)
    markers = Path(args.markers_dir)

    run_source("mls", args.mls_hours, out_root, markers)
    run_source("voxpopuli", args.voxpopuli_hours, out_root, markers)
    run_source("fleurs", args.fleurs_hours, eval_root, markers)

    used = [n for n in ("mls", "voxpopuli", "fleurs")
            if (out_root / n).is_dir() or (eval_root / n).is_dir()]
    if used:
        write_attribution(out_root, used)
        log(f"attribution: {out_root / 'ATTRIBUTION.md'}")
    log("done")
    return 0


if __name__ == "__main__":
    rc = main()
    sys.stdout.flush()
    sys.stderr.flush()
    # Arrow's async parquet reader can abort during interpreter finalization
    # (apache/arrow#45214). Skip finalization so the CLI exits cleanly.
    os._exit(rc)
