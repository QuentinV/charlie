/**
 * Server-initiated speech on an echo device.
 *
 * A reply is framed by the transport that received the utterance
 * (`echo/listen.ts`), but some speech has no incoming turn to answer: a timer
 * ringing (see `skills/timers/`), and any future automation announcement. This
 * module owns that push path: TTS through the Piper container, then the very
 * same framing the device expects — binary PCM16 chunks followed by
 * `playAudio`.
 *
 * `conversation: false` on purpose: an announcement is not a question, so the
 * device must not open a follow-up window — the user did not ask anything.
 */
import { tts } from '../ai/tts';
import { connectedEchos } from './listen';
import { logEcho } from './logs';

/** Same chunk size as the reply path (`listen.ts`): the firmware plays what it
 *  receives in small binary writes, and the JSON frame ends the stream. */
const CHUNK_SIZE = 8192;

/** Speak `text` on the echo connected from `ip`. `false` when it is not there. */
export async function speakToEcho(ip: string, text: string): Promise<boolean> {
    const ws = connectedEchos[ip];
    if (!ws) return false;

    const audio = Buffer.from(await tts({ text, type: 'audio/L16' }));
    for (let i = 0; i < audio.length; i += CHUNK_SIZE) {
        ws.send(audio.subarray(i, i + CHUNK_SIZE), { binary: true });
    }
    ws.send(JSON.stringify({ c: 'playAudio', conversation: false }));
    // A timer rings unattended: a hiccup on the activity log must never turn
    // into an unhandled rejection (which Node throws on by default).
    void logEcho(ip, `[announce] ${text}`).catch(() => undefined);
    return true;
}

/**
 * Speak on the echo that asked for it when it is still connected, otherwise on
 * every connected echo — a timer set from the browser, by the agent or by an
 * automation has no origin device, and a reminder nobody hears is not a
 * reminder.
 *
 * Returns how many echos played it (`0` = nobody is connected, and the log is
 * the only trace). A failing device never prevents the others from speaking.
 */
export async function announce(
    text: string,
    options?: { echoIp?: string }
): Promise<number> {
    const origin = options?.echoIp;

    if (origin && connectedEchos[origin]) {
        return (await speakToEcho(origin, text)) ? 1 : 0;
    }

    let spoken = 0;
    for (const ip of Object.keys(connectedEchos)) {
        try {
            if (await speakToEcho(ip, text)) spoken++;
        } catch (e) {
            console.log(`[announce] ${ip} failed:`, e);
        }
    }

    if (!spoken) {
        console.log(`[announce] no connected echo to announce: ${text}`);
    }
    return spoken;
}
