/**
 * Shared display helpers of the Timers tab.
 *
 * The browser drives the countdown from `expiresAt` (epoch ms, authoritative)
 * on its own tick; the `remainingMs` the server sends is only a snapshot taken
 * when the list was fetched. Nothing here is spoken: the echo gets its sentence
 * from the brain (`skills/timers/service.logic.ts#formatDuration`), and this
 * module is display-only.
 */

/** One-tap durations of the form, in minutes. */
export const PRESET_MINUTES = [1, 5, 10, 15, 30];

/** Remaining ms of a timer at `now` (never negative). */
export const remainingMs = (timer, now) =>
    Math.max(0, (timer?.expiresAt ?? 0) - now);

/** True once the deadline passed: the row says "time's up" until the poll sees
 *  the timer gone (it was announced on the echo in the meantime). */
export const hasRung = (timer, now) => remainingMs(timer, now) <= 0;

/** Elapsed fraction of the timer, for the progress bar. */
export function progress(timer, now) {
    const total = timer?.durationMs ?? 0;
    if (!total) return 0;
    const left = remainingMs(timer, now);
    return Math.min(1, Math.max(0, (total - left) / total));
}

const pad = (n) => String(n).padStart(2, '0');

/**
 * Compact countdown: "1 h 05", "4 min 32", "12 s". Two units at most — a
 * countdown is read at a glance, and the seconds are only interesting when the
 * timer is about to ring.
 */
export function formatRemaining(ms) {
    const total = Math.max(0, Math.round((ms ?? 0) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h) return `${h} h ${pad(m)}`;
    if (m) return `${m} min ${pad(s)}`;
    return `${s} s`;
}

/** Total delay of a timer, as its row title when it has no label ("5 min"). */
export function formatDurationShort(ms) {
    const total = Math.max(0, Math.round((ms ?? 0) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h) return m ? `${h} h ${pad(m)}` : `${h} h`;
    if (m) return s ? `${m} min ${pad(s)}` : `${m} min`;
    return `${s} s`;
}

/** Local clock time of an epoch (ms) as "14:32". Empty when there is none. */
export function formatClockTime(epochMs) {
    if (!epochMs) return '';
    return new Date(epochMs).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
    });
}

/** Local clock time the timer ends at ("14:32"). */
export function formatEndsAt(timer) {
    return formatClockTime(timer?.expiresAt);
}

/** Live timers, soonest first (the API returns them in that order already). */
export function sortTimers(timers) {
    return [...(timers ?? [])].sort((a, b) => a.expiresAt - b.expiresAt);
}
