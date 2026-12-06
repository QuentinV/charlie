/**
 * Timer pure helpers.
 *
 * A timer is a household reminder — "mets un minuteur de dix minutes",
 * "rappelle-moi dans deux minutes". Everything that can be decided without a
 * clock or a socket lives here, so unit conversion, the spoken duration and the
 * guards are unit-tested on their own (see `__tests__/service.logic.test.ts`).
 *
 * **The words are the NLU's business, never this module's**: filling words are
 * stripped by the slot extraction (`ai/nlu/utils.ts#synFillingWords`, where
 * `pour` sits next to `par`), so "mets un minuteur de 5 minutes pour les pâtes"
 * hands over `text: 'pates'` and whatever is left in that slot **is** the label.
 * There is deliberately no vocabulary, no preposition table and no trimming of
 * words here — only time arithmetic and its spoken form.
 *
 * The blocking `wait` action (`tools/actions/impl/timer.ts`) is a deliberate
 * second thing — the delay of an automation action node — and shares none of
 * this: no registry, no label, no announcement.
 */

/** Seconds per unit of the NLU `timeUnit` slot (`ai/nlu/intents.yml`). */
export const UNIT_SECONDS: { [unit: string]: number } = {
    hour: 3600,
    min: 60,
    sec: 1,
};

/** Hard ceiling of a single timer (24 h). A longer request is refused with the
 *  reason, never silently shortened. */
export const MAX_TIMER_MS = 24 * 3600 * 1000;

/** The slots the `setTimer` intent feeds in. */
export interface TimerSlots {
    timeUnit?: string;
    /** Digits or a French number word, as extracted by the NLU. */
    number?: string;
    /** The label, exactly as the NLU left it (its filling words already gone). */
    text?: string;
}

/**
 * Milliseconds asked for by the slots, **unclamped** so the caller can tell "no
 * usable duration" (nothing to do) from "longer than allowed" (the user must be
 * told, not silently shortened). `undefined` when there is no positive amount or
 * no known unit.
 */
export function requestedMs(slots?: TimerSlots): number | undefined {
    const unit = UNIT_SECONDS[String(slots?.timeUnit ?? '').trim()];
    if (!unit) return undefined;

    const amount = Number(String(slots?.number ?? '').replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) return undefined;

    return Math.round(amount * unit * 1000);
}

/** Clamp a requested duration to `maxMs` (`undefined` for a non-positive one). */
export function clampDuration(
    ms: number | undefined,
    maxMs = MAX_TIMER_MS
): number | undefined {
    if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return undefined;
    return Math.min(Math.round(ms), maxMs);
}

/**
 * A duration as the voice says it: "5 minutes", "1 heure et 30 minutes",
 * "45 secondes". Two units are joined with "et", three with a comma then "et".
 */
export function formatDuration(ms: number): string {
    const total = Math.max(0, Math.round(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;

    const plural = (n: number, one: string, many: string) =>
        `${n} ${n === 1 ? one : many}`;

    const parts: string[] = [];
    if (hours) parts.push(plural(hours, 'heure', 'heures'));
    if (minutes) parts.push(plural(minutes, 'minute', 'minutes'));
    if (seconds) parts.push(plural(seconds, 'seconde', 'secondes'));

    if (!parts.length) return '0 seconde';
    if (parts.length === 1) return parts[0];
    return `${parts.slice(0, -1).join(', ')} et ${parts[parts.length - 1]}`;
}

/** One timer as the voice says it: "5 minutes pour les pâtes". */
export function spokenTimer(durationMs: number, label?: string): string {
    const duration = formatDuration(durationMs);
    return label ? `${duration} pour ${label}` : duration;
}
