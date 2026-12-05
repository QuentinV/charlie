/**
 * The timer ring: a short oven-style tone, as PCM the echo already plays.
 *
 * **Why the tone is synthesised here.** The echo protocol has no tone, beep or
 * alarm command: a device plays whatever binary PCM16 it receives and
 * `playAudio` closes the stream (`echo/announce.ts`). So an alarm is something
 * the brain generates. The p4 firmware does own a tone generator
 * (`echo_audio_play_tone()` in `echo_audio.cpp`), but nothing in the WS protocol
 * reaches it — using it would mean a new command *and* an OTA on every deployed
 * unit, for 1.3 s of sound that costs one `Math.sin` loop here. The legacy
 * ESP32-S3 library has no such helper at all, and the PCM path is the one every
 * device already has.
 *
 * **Why the format is not negotiable.** Both firmware families play at
 * 22050 Hz mono, signed 16-bit, little-endian: the p4 uses
 * `ECHO_VOICE_TTS_RATE_HZ` (default 22050) for whatever `echo_audio_play()`
 * receives, and the legacy ESP32-S3 library configures its I2S output at
 * 22050 Hz too. Any other rate would play back transposed. A WAV or MP3 asset
 * is not an option either: there is no decoder in the device's audio path.
 *
 * **Why this shape.** Six short pulses trilling between 1046 Hz (C6) and
 * 1318 Hz (E6) — what an oven sounds like, not what a phone notification
 * sounds like, and short enough (≈1.3 s) that the spoken sentence follows
 * immediately. Every sample is the same arithmetic the firmware's own tone does
 * (`echo_audio_play_tone()`: `sin(step * i) * env * 12000`), so the ring sounds
 * like the device rather than like a foreign asset: a sine at ≈ -9 dBFS, and a
 * linear 10 ms fade at both edges of every pulse (a hard edge from silence to
 * full scale clicks on a small speaker, which reads as a fault, not an alarm).
 */

/** Sample rate of every device in the household, in Hz. */
export const CHIME_RATE_HZ = 22050;

/** Peak amplitude: 12000 ≈ -9 dBFS, the firmware tone's own level
 *  (`echo_audio.cpp`: "comfortable on the NS4150B"). */
const AMPLITUDE = 12000;

const PULSE_MS = 140;
const GAP_MS = 90;
/** Linear ramp at both edges of every pulse, so a pulse never starts or stops hard. */
const FADE_MS = 10;

/** C6 / E6, alternating: an alarm that carries across a kitchen. */
const PULSES = [1046, 1318, 1046, 1318, 1046, 1318];

/** How many samples a duration is worth at the device's rate. */
const samplesFor = (ms: number): number => Math.round((CHIME_RATE_HZ * ms) / 1000);

function render(): Buffer {
    const pulse = samplesFor(PULSE_MS);
    const gap = samplesFor(GAP_MS);
    const fade = Math.max(1, samplesFor(FADE_MS));
    const total = PULSES.length * pulse + (PULSES.length - 1) * gap;
    // Zero-filled, so the gaps between pulses are already silence.
    const pcm = Buffer.alloc(total * 2);

    let offset = 0;
    PULSES.forEach((hz, index) => {
        for (let i = 0; i < pulse; i += 1) {
            const ramp = Math.min(1, i / fade, (pulse - 1 - i) / fade);
            const value = Math.round(
                AMPLITUDE * Math.sin((2 * Math.PI * hz * i) / CHIME_RATE_HZ) * ramp
            );
            pcm.writeInt16LE(value, offset * 2);
            offset += 1;
        }
        if (index < PULSES.length - 1) offset += gap;
    });

    return pcm;
}

let cached: Buffer | undefined;

/**
 * The alarm, as raw PCM16 mono at `CHIME_RATE_HZ` — ready to be framed exactly
 * like TTS audio. Built once (≈57 KB) and handed out as the same buffer, so a
 * ringing timer pays neither the synthesis nor an allocation.
 */
export function chimePcm(): Buffer {
    cached = cached ?? render();
    return cached;
}

/** Length of the alarm in ms — what an announcement adds before the sentence. */
export function chimeDurationMs(): number {
    return Math.round((chimePcm().length / 2 / CHIME_RATE_HZ) * 1000);
}