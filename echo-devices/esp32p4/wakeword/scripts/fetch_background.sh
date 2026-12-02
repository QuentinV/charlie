#!/usr/bin/env bash
# Download ambient background audio + room impulse responses for augmentation.
#
# prepare_features.py mixes these into the positives (Augmentation.background_paths
# and impulse_paths) to simulate noisy rooms and real acoustics. Without them the
# augmenter logs "background mixing off" and only does EQ/noise/gain.
#
# Sources (license-clean by default):
#   MUSAN      CC-BY 4.0    noise + music background (the ~11 GB speech/ part is skipped)
#   openSLR28  Apache 2.0   real + simulated RIRs, point-source noise
#   ESC-50     CC-BY-NC     household/kitchen sounds (opt-in: INCLUDE_ESC50=1)
#
# Resumable: existing (non-empty) dirs are skipped, downloads use wget -c.
. "$(dirname "$0")/lib.sh"

BG="$DATA/background"
RIR="$DATA/rir"
DL="$DATA/downloads"
MARK="$DATA/.markers/fetch_background.done"
INCLUDE_ESC50="${INCLUDE_ESC50:-0}"

ensure_dir "$BG" "$RIR" "$DL"

# --- MUSAN: noise + music only (skip the ~11 GB speech/ part) --------------
if [ -d "$BG/musan/noise" ] || [ -d "$BG/musan/music" ]; then
    ok "MUSAN already extracted"
else
    tar="$DL/musan.tar.gz"
    fetch_url "https://www.openslr.org/resources/17/musan.tar.gz" "$tar"
    log "extracting MUSAN noise + music (this takes a while)"
    tar -xzf "$tar" -C "$BG" --wildcards 'musan/noise/*' 'musan/music/*'
fi

# --- openSLR28: RIRs -> data/rir, point-source noise -> background ---------
if [ -d "$RIR" ] && [ -n "$(ls -A "$RIR" 2>/dev/null || true)" ]; then
    ok "RIRs already present"
else
    zip="$DL/rirs_noises.zip"
    fetch_url "https://www.openslr.org/resources/28/rirs_noises.zip" "$zip"
    log "extracting RIRs + noise"
    tmp="$DL/rirs_noises_extract"
    ensure_dir "$tmp"
    unzip -q -o "$zip" -d "$tmp"
    # Flatten every RIR wav into data/rir so the augmenter finds them.
    find "$tmp" -type f -iname '*.wav' -ipath '*rir*' -exec cp -n {} "$RIR/" \; 2>/dev/null || true
    # Point-source noises become extra background.
    ensure_dir "$BG/rirs_noises"
    find "$tmp" -type f -iname '*.wav' -ipath '*noise*' -exec cp -n {} "$BG/rirs_noises/" \; 2>/dev/null || true
fi

# --- ESC-50 (opt-in, CC-BY-NC): household / kitchen sounds ----------------
if [ "$INCLUDE_ESC50" = "1" ]; then
    esc="$BG/esc50"
    if [ -d "$esc" ] && [ -n "$(ls -A "$esc" 2>/dev/null || true)" ]; then
        ok "ESC-50 already present"
    else
        zip="$DL/ESC-50-master.zip"
        fetch_url "https://github.com/karoldvl/ESC-50/archive/refs/heads/master.zip" "$zip"
        ensure_dir "$DL/esc50_extract"
        unzip -q -o "$zip" -d "$DL/esc50_extract"
        ensure_dir "$esc"
        cp -n "$DL/esc50_extract"/ESC-50-master/audio/*.wav "$esc/" 2>/dev/null || true
    fi
else
    log "ESC-50 skipped (set INCLUDE_ESC50=1 to include; CC-BY-NC)"
fi

cat > "$BG/ATTRIBUTION.md" <<'EOF'
# Background audio — attribution

- MUSAN (music / speech / noise) — CC-BY 4.0 — https://www.openslr.org/17/
- openSLR28 RIR & noise DB — Apache 2.0 — https://www.openslr.org/28/
- ESC-50 (opt-in) — CC-BY-NC 3.0 — https://github.com/karoldvl/ESC-50

Downloaded by wakeword/scripts/fetch_background.sh.
EOF

mark_stage "$MARK"
ok "background under $BG, RIRs under $RIR"
