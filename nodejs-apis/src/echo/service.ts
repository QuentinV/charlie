import { connectedEchos } from './listen';

export async function sendToConnectedEchos(ip: string, object: any) {
    await connectedEchos[ip]?.send(JSON.stringify(object));
}

/**
 * Send the same command to every echo currently connected.
 *
 * For a **push nobody asked for** (the `timers` rack, see `skills/timers`): the
 * brain decided the state changed, so every panel that shows that state must be
 * told — not only the echo the change came from. A socket that fails is logged
 * and skipped: one dead device never blocks the others.
 */
export async function broadcastToConnectedEchos(object: any) {
    const payload = JSON.stringify(object);
    await Promise.all(
        Object.keys(connectedEchos).map(async (ip) => {
            try {
                await connectedEchos[ip]?.send(payload);
            } catch (e) {
                console.log(`[echo] push to ${ip} failed:`, e);
            }
        })
    );
}

export async function setWakeUpWordAccuracy(
    ip: string,
    wakeWordAccuracy: number
) {
    await sendToConnectedEchos(ip, {
        c: 'setWakeUpWordAccuracy',
        v: wakeWordAccuracy,
    });
}

export async function setServerIp(ip: string, serverIp: string) {
    await sendToConnectedEchos(ip, {
        c: 'setServerIp',
        v: serverIp,
    });
}

export async function startOTA(ip: string) {
    await sendToConnectedEchos(ip, { c: 'OTA' });
}

/** Ask the device to report its versions (and its MAC) right now. */
export async function askVersions(ip: string) {
    await sendToConnectedEchos(ip, { c: 'getVersions' });
}

interface UpdateDisplayRequest {
    k: number; // screen key
    texts: {
        ts?: number; // text size, default 1
        v: string; // text
        cx?: number; // cursor x
        cy?: number; // cursor y
        r?: number; // rotation
    }[];
}

export async function updateDisplays(
    ip: string,
    requests: UpdateDisplayRequest[]
) {
    await sendToConnectedEchos(ip, { c: 'updateDisplays', v: requests });
}
