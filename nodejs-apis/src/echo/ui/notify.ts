/**
 * Tell a connected Echo that its UI changed.
 *
 * The device pulls its bundle, so a publish alone is only seen on the next
 * revision poll (`CONFIG_ECHO_SCREEN_POLL_INTERVAL_S`, 30 s). The firmware
 * understands a tiny `uiReload` command that wakes its fetch task immediately
 * (`echo_ha` → `ECHO_EVT_UI_RELOAD` → `echo_screen`), which is what makes a tap
 * or a spoken step change feel instant.
 *
 * This module is the only place that knows both the UI and the socket list; the
 * cook publisher takes it as an injected notifier to avoid a require cycle
 * (`listen.ts` → AI flow → voice tools → cook publisher).
 */
import { connectedEchos, resolveConnectedIp } from '../listen';

/** Server -> device command understood by the firmware (`uiReload`). */
export const UI_RELOAD_COMMAND = 'uiReload';

/** Send `uiReload` to the device behind `mac`. `false` when it is not live. */
export function notifyUiReload(mac?: string | null): boolean {
    const ip = resolveConnectedIp(mac);
    const socket = ip ? connectedEchos[ip] : undefined;
    if (!socket) return false;
    try {
        socket.send(JSON.stringify({ c: UI_RELOAD_COMMAND }));
        return true;
    } catch {
        return false;
    }
}