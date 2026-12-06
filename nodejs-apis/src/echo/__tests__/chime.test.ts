import { CHIME_RATE_HZ, chimeDurationMs, chimePcm } from '../chime';

describe('timer chime', () => {
    const pcm = chimePcm();
    const pulse = Math.round((CHIME_RATE_HZ * 140) / 1000);
    const gap = Math.round((CHIME_RATE_HZ * 90) / 1000);
    const fade = Math.round((CHIME_RATE_HZ * 10) / 1000);

    /** The samples in `[from, from + count)`, as signed 16-bit values. */
    const samples = (from: number, count: number) =>
        Array.from({ length: count }, (_unused, i) => pcm.readInt16LE((from + i) * 2));
    const peak = (values: number[]) => Math.max(...values.map((value) => Math.abs(value)));

    it('is 16-bit mono at the devices rate', () => {
        // Both firmware families play 22050 Hz: the p4 uses
        // ECHO_VOICE_TTS_RATE_HZ for whatever echo_audio_play receives, the
        // legacy S3 configures its I2S output at the same rate.
        expect(CHIME_RATE_HZ).toBe(22050);
        expect(pcm.length % 2).toBe(0);
    });

    it('stays a short burst, no longer than a sentence', () => {
        // The device streams the tone exactly as it streams speech: it expands
        // what it receives to stereo and pushes it into the stream buffer the
        // playback task drains (echo_audio.cpp), so only the rate and the length
        // matter here — 1.3 s reads as an alarm, and this stays far below a
        // sentence-sized payload.
        expect(pcm.length).toBeLessThan(64 * 1024);
        expect(chimeDurationMs()).toBeGreaterThan(900);
        expect(chimeDurationMs()).toBeLessThan(2000);
    });

    it('is built once and handed out as the same buffer', () => {
        expect(chimePcm()).toBe(pcm);
    });

    it('alternates a tone with silence between the pulses', () => {
        // A pulse carries at full amplitude (12000 ≈ -9 dBFS)…
        expect(peak(samples(300, pulse - 600))).toBeGreaterThan(11000);
        // …and the gaps are digital silence, not a quiet carrier.
        expect(samples(pulse, gap).every((value) => value === 0)).toBe(true);
    });

    it('ramps in and out of every pulse, so nothing clicks', () => {
        // The first and last sample of a pulse are exactly zero, and the ramp
        // keeps the first 30 samples far under the amplitude: a step from
        // silence to 12000 is heard as a click on a small speaker.
        const rampIn = 30;
        expect(pcm.readInt16LE(0)).toBe(0);
        expect(pcm.readInt16LE((pulse - 1) * 2)).toBe(0);
        expect(peak(samples(0, rampIn))).toBeLessThan(2000);
        expect(peak(samples(pulse - rampIn, rampIn))).toBeLessThan(2000);
        // 10 ms in, the pulse is at full amplitude.
        expect(peak(samples(fade, pulse - 2 * fade - 1))).toBeGreaterThan(11000);
    });

    it('ends on a pulse, not on a trailing gap', () => {
        const last = pcm.readInt16LE(pcm.length - 2);
        expect(last).toBe(0);
        // The sample before the tail is already inside the fade-out, so the
        // buffer is not padded with silence past the last pulse.
        expect(pcm.length).toBe((6 * pulse + 5 * gap) * 2);
    });
});