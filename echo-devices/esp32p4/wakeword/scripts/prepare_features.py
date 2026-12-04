#!/usr/bin/env python3
"""Build microWakeWord spectrogram feature sets (mmap_ninja) from the raw French
TTS positives.

The features are produced with microWakeWord's own audio pipeline
(Clips -> Augmentation -> SpectrogramGeneration -> TensorFlow microfrontend),
so they are interchangeable with the canonical negative feature sets fetched by
scripts/fetch_negatives.sh (16 kHz, 40 channels, PCAN on, 10 ms step).

Output layout mirrors microWakeWord's MmapFeatureGenerator, which globs
'<features_dir>/<mode>/**/*_mmap/' (mode in training / validation / testing /
validation_ambient / testing_ambient):
    positives/training/positives_mmap/          positive training spectrograms
    positives/validation/positives_mmap/        held-out voice (validation)
    positives/testing/positives_mmap/           held-out voice (streaming ROC)
    french_speech/training/french_speech_mmap/  French speech negatives

Augmentation is the main quality lever in the TTS-only phase, so the default
profile is deliberately aggressive (pitch shift, EQ, distortion, band-stop,
colour noise, background noise, gain, RIR).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from mmap_ninja.ragged import RaggedMmap

from microwakeword.audio.augmentation import Augmentation
from microwakeword.audio.clips import Clips
from microwakeword.audio.spectrograms import SpectrogramGeneration


def log(msg: str) -> None:
    print(f"[kws] {msg}", flush=True)


def discover_voice_dirs(root: Path) -> dict[str, list[Path]]:
    """Map voice name -> list of clip directories.

    Layout produced by generate_positives.sh: <root>/<phrase>/<voice>/*.wav
    """
    voices: dict[str, list[Path]] = {}
    for phrase_dir in sorted(p for p in root.iterdir() if p.is_dir()):
        for voice_dir in sorted(p for p in phrase_dir.iterdir() if p.is_dir()):
            voices.setdefault(voice_dir.name, []).append(voice_dir)
    return voices


def leaf_dirs_with_wavs(root: Path) -> list[Path]:
    """Return every directory under root that directly contains .wav files."""
    if not root.is_dir():
        return []
    return sorted({p.parent for p in root.rglob("*.wav")})


def resolve_impulse_dir(explicit: str | None, data_dir: Path) -> list[str]:
    if explicit:
        p = Path(explicit)
        return [str(p)] if p.is_dir() else []
    rir = data_dir / "rir"
    if rir.is_dir() and any(rir.iterdir()):
        return [str(rir)]
    # Fall back to the impulses bundled with piper-sample-generator.
    try:
        import piper_sample_generator  # type: ignore

        bundled = Path(piper_sample_generator.__file__).parent / "impulses"
        if bundled.is_dir():
            log(f"RIR: using piper bundled impulses ({bundled})")
            return [str(bundled)]
    except Exception as exc:  # pragma: no cover - defensive
        log(f"WARN: could not locate piper impulses ({exc})")
    return []


def resolve_background_dir(explicit: str | None, data_dir: Path) -> list[str]:
    if explicit:
        p = Path(explicit)
        return [str(p)] if p.is_dir() and any(p.iterdir()) else []
    bg = data_dir / "background"
    if bg.is_dir() and any(bg.iterdir()):
        return [str(bg)]
    log("background: none found (data/background empty) - background mixing off")
    return []


def build_augmenter(args, data_dir: Path) -> Augmentation:
    # Aggressive profile for synthetic-only positives.
    probabilities = {
        "SevenBandParametricEQ": 0.5,
        "TanhDistortion": 0.25,
        "PitchShift": 0.4,
        "BandStopFilter": 0.25,
        "AddColorNoise": 0.5,
        "AddBackgroundNoise": 0.75,
        "Gain": 1.0,
        "GainTransition": 0.25,
        "RIR": 0.5,
    }
    impulses = resolve_impulse_dir(args.impulse_dir, data_dir)
    backgrounds = resolve_background_dir(args.background_dir, data_dir)
    return Augmentation(
        augmentation_duration_s=args.augmentation_duration_s,
        augmentation_probabilities=probabilities,
        impulse_paths=impulses,
        background_paths=backgrounds,
        background_min_snr_db=args.background_min_snr_db,
        background_max_snr_db=args.background_max_snr_db,
        min_gain_db=args.min_gain_db,
        max_gain_db=args.max_gain_db,
        min_jitter_s=0.0,
        max_jitter_s=0.2,
        truncate_randomly=True,
    )


def feature_stream(dirs, augmenter, step_ms, per_dir):
    """Yield exactly len(dirs) * per_dir spectrograms (one per generated clip)."""
    for d in dirs:
        clips = Clips(
            input_directory=str(d),
            file_pattern="*.wav",
            repeat_clip_min_duration_s=0.75,
            remove_silence=False,
        )
        gen = SpectrogramGeneration(clips=clips, augmenter=augmenter, step_ms=step_ms)
        for spec in gen.spectrogram_generator(random=True, max_clips=per_dir):
            yield spec


def write_mmap(features_dir, mode, mmap_name, dirs, augmenter, step_ms, per_dir):
    """Write one RaggedMmap at <features_dir>/<mode>/<mmap_name>/.

    microWakeWord's MmapFeatureGenerator globs '<features_dir>/<mode>/**/*_mmap/',
    so <mmap_name> must end in '_mmap' and <mode> must be one of training,
    validation, testing, validation_ambient, testing_ambient.
    """
    if not dirs:
        return
    target = Path(features_dir) / mode / mmap_name
    if target.exists() and any(target.iterdir()):
        log(f"features already exist: {target}")
        return
    target.mkdir(parents=True, exist_ok=True)
    log(f"building {target}: {len(dirs)} dirs x {per_dir} = {per_dir * len(dirs)} spectrograms")
    # mmap_ninja API: from_generator(out_dir, sample_generator, batch_size, verbose).
    # The sample count is defined by the generator (consumed to StopIteration).
    RaggedMmap.from_generator(
        out_dir=str(target),
        sample_generator=feature_stream(dirs, augmenter, step_ms, per_dir),
        batch_size=1000,
        verbose=True,
    )
    log(f"wrote {target}")


def main() -> int:
    p = argparse.ArgumentParser(description="Build microWakeWord feature sets from TTS positives")
    p.add_argument("--positives-dir", default="/work/data/positives_augmented")
    p.add_argument("--data-dir", default="/work/data")
    p.add_argument("--out-root", default="/work/data/features")
    p.add_argument("--window-step-ms", type=int, default=10)
    p.add_argument("--samples", type=int, default=30000, help="target total training spectrograms")
    p.add_argument("--holdout-voice", default="", help="voice reserved for the validation set")
    p.add_argument("--holdout-samples", type=int, default=2000)
    p.add_argument("--test-voice", default="", help="voice reserved for the testing set")
    p.add_argument("--test-samples", type=int, default=2000)
    p.add_argument("--augmentation-duration-s", type=float, default=None)
    p.add_argument("--impulse-dir", default=None)
    p.add_argument("--background-dir", default=None)
    p.add_argument("--background-min-snr-db", type=int, default=-10)
    p.add_argument("--background-max-snr-db", type=int, default=10)
    p.add_argument("--min-gain-db", type=float, default=-45.0)
    p.add_argument("--max-gain-db", type=float, default=0.0)
    p.add_argument("--no-augment", action="store_true")
    p.add_argument("--french-dir", default="/work/data/french_speech")
    p.add_argument("--french-samples", type=int, default=20000)
    p.add_argument("--augment-negatives", action="store_true")
    args = p.parse_args()

    data_dir = Path(args.data_dir)
    pos_root = Path(args.positives_dir)
    if not pos_root.is_dir():
        log(f"ERROR: positives dir not found: {pos_root}")
        return 1
    if pos_root.name == "positives_raw":
        log("WARN: input looks like 22050 Hz raw audio; run augment_positives.sh "
            "first (features assume 16 kHz).")

    voices = discover_voice_dirs(pos_root)
    if not voices:
        leaves = leaf_dirs_with_wavs(pos_root)
        if leaves:
            log("WARN: no <phrase>/<voice> layout; using leaf dirs as one group")
            voices = {"all": leaves}
        else:
            log(f"ERROR: no clip directories containing .wav under {pos_root}")
            return 1
    log(f"sources: {', '.join(sorted(voices))}")

    all_dirs = [d for dirs in voices.values() for d in dirs]

    val_dirs = voices.get(args.holdout_voice, []) if args.holdout_voice else []
    test_dirs = voices.get(args.test_voice, []) if args.test_voice else []
    if args.holdout_voice and not val_dirs:
        log(f"WARN: validation voice '{args.holdout_voice}' not found")
    if args.test_voice and not test_dirs:
        log(f"WARN: testing voice '{args.test_voice}' not found")

    used = set(val_dirs) | set(test_dirs)
    train_dirs = [d for d in all_dirs if d not in used]
    if not train_dirs:                       # never end up with nothing to train on
        train_dirs = all_dirs
        val_dirs = val_dirs or train_dirs[:1]
        test_dirs = test_dirs or train_dirs[1:2]

    augmenter = None if args.no_augment else build_augmenter(args, data_dir)
    out_root = Path(args.out_root)

    per_dir = max(1, args.samples // max(1, len(train_dirs)))
    write_mmap(out_root / "positives", "training", "positives_mmap",
               train_dirs, augmenter, args.window_step_ms, per_dir)
    if val_dirs:
        write_mmap(out_root / "positives", "validation", "positives_mmap",
                   val_dirs, augmenter, args.window_step_ms,
                   max(1, args.holdout_samples // len(val_dirs)))
    if test_dirs:
        write_mmap(out_root / "positives", "testing", "positives_mmap",
                   test_dirs, augmenter, args.window_step_ms,
                   max(1, args.test_samples // len(test_dirs)))

    # French speech negatives (real French speech the model must not trigger on).
    fr_dirs = leaf_dirs_with_wavs(Path(args.french_dir))
    if fr_dirs:
        fr_aug = augmenter if args.augment_negatives else None
        fr_per_dir = max(1, args.french_samples // len(fr_dirs))
        write_mmap(out_root / "french_speech", "training", "french_speech_mmap",
                   fr_dirs, fr_aug, args.window_step_ms, fr_per_dir)
    else:
        log(f"no French negatives under {args.french_dir} "
            "(run fetch_french_negatives.py)")

    log("done")
    return 0


if __name__ == "__main__":
    sys.exit(main())
