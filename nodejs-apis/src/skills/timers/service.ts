/**
 * The household timers (spoken reminders).
 *
 * Deliberately **in memory**: a timer is a live thing, not a record. It is
 * created here, it rings here and it is gone — a restart forgets every timer,
 * by design (there is no collection for them, and `Timer` carries no `_id`).
 * The activity log keeps the trace of what was set and what rang.
 *
 * When one expires, the announcement is pushed to the echo that asked for it,
 * or to every connected echo when there is no origin device (a timer set from
 * the browser, by the agent or by an automation). See `echo/announce.ts`.
 *
 * A ring is an **oven alarm**, not a spoken word: the announcement starts with
 * the tone of `echo/chime.ts` (the protocol has no tone command, so it travels
 * as PCM ahead of the sentence). And what rang stays visible for a while — the
 * last `TIMER_HISTORY` rings are kept here, in memory like the timers
 * themselves, for the kitchen announcements and voice answers.
 *
 * Every change of the rack (a new timer, a ring, a cancellation) is also pushed
 * to **every connected echo** as a `timers` command (`echo/service.ts`), which
 * the 10.1-inch panel renders as its timer cards. The payload, `panelTimers()`,
 * is the creation order of the live timers and the rings, capped at
 * `PANEL_TIMERS_MAX`.
 */
import { randomUUID } from 'crypto';
import { log } from '../../manager/services/activities';
import { announce } from '../../echo/announce';
import {
    broadcastToConnectedEchos,
    sendToConnectedEchos,
} from '../../echo/service';
import { sendPushNotifcation } from '../../core/notifications';
import { t } from '../../tools/actions/langs';
import { Timer } from '../../types';
import {
    clampDuration,
    formatDuration,
    MAX_TIMER_MS,
    requestedMs,
    TimerSlots,
} from './service.logic';

export interface CreateTimerRequest {
    /** Explicit delay in ms (REST / agentic tool). */
    durationMs?: number;
    /** NLU slots, when the timer comes from a spoken command. */
    slots?: TimerSlots;
    /** Free label ("pâtes") — verbatim, the NLU's `text` slot. An unnamed timer
     *  is announced with its delay instead. */
    label?: string;
    /** Recognized speaker who asked for it, if any. */
    user?: string;
    /** Echo the request came from, announced first (see `echo/announce.ts`). */
    echoIp?: string;
}

export type CreateTimerResult =
    | { ok: true; timer: Timer }
    | { ok: false; reason: 'missing' | 'too-long' };

interface Runtime {
    /** `remainingMs` is computed on read, never stored. */
    info: Omit<Timer, 'remainingMs'>;
    handle: ReturnType<typeof setTimeout>;
}

const timers = new Map<string, Runtime>();

/**
 * How many finished timers the kitchen panel keeps visible. Five fills the
 * timers page of the 10" panel next to the live rows without turning it into a
 * log — the activity log is where the durable record lives.
 */
export const TIMER_HISTORY = 5;

/** One timer that rang: what it was for, how long it was, when it went off. */
export interface FinishedTimer {
    label?: string;
    durationMs: number;
    /** Wall clock of the ring (`Date.now()`), printed as `- fini 12:34`. */
    firedAt: number;
    /** When the timer was created, so the rack keeps **creation order** (a ring
     *  and a live timer are one chronological list on the panel). */
    createdAt: number;
    /** Recognized speaker who set it, if any (the web UI shows it). */
    user?: string;
}

/** Most recent first, bounded by `TIMER_HISTORY`. In memory, like the timers. */
const finished: FinishedTimer[] = [];

/** The last rings, most recent first. A copy: callers never own the ring. */
export function lastFinishedTimers(): FinishedTimer[] {
    return [...finished];
}

/**
 * Accent/case insensitive comparison key: two spellings of one label are one
 * timer. It only ever **compares** — the label itself is whatever was handed
 * over (the NLU's `text` slot, or a REST/agent caller's string), never re-parsed
 * and never trimmed of words here.
 */
function labelKey(label: string): string {
    return label
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function toTimer(runtime: Runtime): Timer {
    return {
        ...runtime.info,
        remainingMs: Math.max(0, runtime.info.expiresAt - Date.now()),
    };
}

/** Live timers, soonest first. */
export function listTimers(): Timer[] {
    return [...timers.values()]
        .map(toTimer)
        .sort((a, b) => a.expiresAt - b.expiresAt);
}

/* -------------------------------------------------------------- panel push */

/**
 * How many timers the kitchen panel rack shows (matches the device's
 * `ECHO_TIMERS_MAX` / `ES_TIMER_MAX`). The rack is a glance surface, not a log;
 * the activity log is where the durable record lives.
 */
export const PANEL_TIMERS_MAX = 6;

/** One card of the `timers` WebSocket push (`echo_ha` parses it verbatim). */
export interface PanelTimer {
    label?: string;
    /** Milliseconds left; `0` on a done card. */
    remainingMs: number;
    /** The delay the timer was set for (a done card prints it as its "time"). */
    durationMs: number;
    /** True = the timer rang: the panel paints it in red. */
    done: boolean;
}

interface OrderedTimer extends PanelTimer {
    createdAt: number;
}

/**
 * The rack the panels render: the **creation order** of the live timers and the
 * rings, one chronological list (a timer set first stays left of a ring that
 * happened after it), capped at `PANEL_TIMERS_MAX`.
 */
export function panelTimers(): PanelTimer[] {
    const entries: OrderedTimer[] = [
        ...[...timers.values()].map(toTimer).map((timer) => ({
            createdAt: timer.createdAt,
            label: timer.label,
            remainingMs: timer.remainingMs,
            durationMs: timer.durationMs,
            done: false,
        })),
        ...finished.map((ring) => ({
            createdAt: ring.createdAt,
            label: ring.label,
            remainingMs: 0,
            durationMs: ring.durationMs,
            done: true,
        })),
    ];

    entries.sort((a, b) => a.createdAt - b.createdAt);
    return entries.slice(0, PANEL_TIMERS_MAX).map(({ createdAt, ...card }) => card);
}

/** Push the rack to every connected echo (a change nobody asked for). */
export function pushTimers(): void {
    void broadcastToConnectedEchos({ c: 'timers', v: panelTimers() }).catch(
        (e) => console.log('[timers] panel push failed:', e)
    );
}

/** Push the rack to one echo (a device that just connected must catch up). */
export function pushTimersToEcho(ip: string): void {
    void sendToConnectedEchos(ip, { c: 'timers', v: panelTimers() }).catch((e) =>
        console.log('[timers] panel push failed:', e)
    );
}

/** Replace the live timer carrying this label, so "le minuteur des pâtes"
 *  restarts instead of ringing twice. Returns the replaced id, if any. */
function replaceByLabel(label?: string): string | undefined {
    if (!label) return undefined;
    const wanted = labelKey(label);

    for (const [id, runtime] of timers) {
        const current = runtime.info.label;
        if (current && labelKey(current) === wanted) {
            clearTimeout(runtime.handle);
            timers.delete(id);
            return id;
        }
    }
}

/**
 * What the timer says when it rings: its label when it has one, its delay
 * otherwise. It is announced on the echo *and* pushed to every subscribed
 * browser. A failing announcement or push never propagates — a lost reminder
 * must not crash the process.
 */
function fire(id: string): void {
    const runtime = timers.get(id);
    if (!runtime) return;
    timers.delete(id);

    const { label, durationMs, echoIp, user } = runtime.info;
    const text = label
        ? t('timer.firedLabel', { label })
        : t('timer.fired', { duration: formatDuration(durationMs) });

    // Recorded before announcing: the kitchen panel must show the ring even when
    // no echo is connected to hear it. Same lifetime as the timers (a restart
    // forgets), and only a timer that actually rang belongs here — a cancelled
    // one never happened as far as the cook is concerned.
    finished.unshift({
        label,
        durationMs,
        firedAt: Date.now(),
        createdAt: runtime.info.createdAt,
        ...(user ? { user } : {}),
    });
    if (finished.length > TIMER_HISTORY) finished.length = TIMER_HISTORY;

    // The rack gained a done card: tell the panels before the (possibly slow)
    // announcement, so the ring is visible even if the echo never answers.
    pushTimers();

    const message = label
        ? `Minuteur "${label}" a sonné`
        : `Minuteur de ${formatDuration(durationMs)} a sonné`;
    void log('TIMERS', message, {
        context: { user, label, durationMs },
    }).catch(() => undefined);

    // `chime: true` is what makes it an alarm: the tone plays first, then the
    // sentence (`echo/announce.ts`, `echo/chime.ts`).
    void announce(text, { echoIp, chime: true }).catch((e) =>
        console.log('[timers] announcement failed:', e)
    );

    // Push with the same sentence the echo speaks. `sendPushNotifcation` is a
    // no-op without VAPID config, so an unconfigured install is unaffected.
    void sendPushNotifcation({ title: t('timer.firedTitle'), body: text }).catch(
        () => undefined
    );
}

/**
 * Create a timer. Either `durationMs` (REST/agent) or `slots` (voice) must carry
 * a usable delay; a delay beyond the 24 h cap is refused rather than silently
 * shortened, so the user hears why.
 */
export function newTimer(request: CreateTimerRequest): CreateTimerResult {
    const asked = request.durationMs ?? requestedMs(request.slots);
    if (asked === undefined) return { ok: false, reason: 'missing' };

    // Always on, and capped — the timers have no setting.
    if (asked > MAX_TIMER_MS) return { ok: false, reason: 'too-long' };
    const durationMs = clampDuration(asked)!;

    const label = request.label?.trim() || undefined;
    const id = randomUUID();
    const now = Date.now();
    const info: Omit<Timer, 'remainingMs'> = {
        id,
        label,
        durationMs,
        createdAt: now,
        expiresAt: now + durationMs,
        user: request.user,
        echoIp: request.echoIp,
    };

    if (replaceByLabel(label)) {
        void log('TIMERS', `Minuteur "${label}" remplacé`).catch(() => undefined);
    }

    const handle = setTimeout(() => fire(id), durationMs);
    handle.unref?.();
    timers.set(id, { info, handle });

    // The rack gained a card: every connected panel must show it.
    pushTimers();

    return { ok: true, timer: { ...info, remainingMs: durationMs } };
}

/**
 * Cancel the timers matching an id or a label (all of them for a label: two
 * "pâtes" cannot be told apart by voice). Returns what was cancelled; an empty
 * result means nothing matched.
 */
export function cancelTimer(idOrLabel?: string): Timer[] {
    const needle = String(idOrLabel ?? '').trim();
    if (!needle) return [];
    const wanted = labelKey(needle);

    const cancelled: Timer[] = [];
    for (const [id, runtime] of [...timers]) {
        const label = runtime.info.label;
        if (id !== needle && !(label && labelKey(label) === wanted)) continue;

        clearTimeout(runtime.handle);
        timers.delete(id);
        cancelled.push(toTimer(runtime));
    }

    if (cancelled.length) {
        pushTimers(); // the rack lost a card
    }
    return cancelled;
}

/** Cancel every live timer. Returns how many were dropped. */
export function cancelAll(): number {
    const count = timers.size;
    for (const runtime of timers.values()) clearTimeout(runtime.handle);
    timers.clear();
    if (count) {
        pushTimers(); // the rack is empty again
    }
    return count;
}

/** Drop every timer and its handle, and the ring history (tests: module state). */
export function resetTimersForTest(): void {
    cancelAll();
    finished.length = 0;
}
