import { shortDuration } from '../../skills/cook/steps';
import { lastFinishedTimers, listTimers } from '../../skills/timers/service';
import { getSession } from '../cook/session';
import { loadDevice, resolveDeviceProperty } from '../dashboard/screensUpdates';

/**
 * Resolve `external.*` variables for the device's pull API.
 *
 * The device asks for a batch of paths (`GET /echo/:id/ui/vars?p=…&p=…`) and
 * renders the answers without blocking its UI task. Charlie is the only side
 * that knows how to read a device document, so it does the lookup here and the
 * device caches the result for the ttl declared in its bundle.
 *
 * Three namespaces, three owners:
 *
 *   * `external.devices.<Name>.<path>` — a household device's state, shared with
 *     the legacy screen refresher (one 1 s cache per wave);
 *   * `external.timers.*` — the live kitchen timers (`skills/timers`), rendered
 *     as ready-to-print text so the panel never does arithmetic;
 *   * `external.cook.*` — the cooking session of the device that asked.
 *
 * Path grammar (`external.devices.<Name>.<path>`) mirrors the placeholder
 * syntax the existing `screensUpdates` refresh already resolves, so both code
 * paths share one 1 s device cache and one state refresh per wave.
 */

export interface ResolvedVars {
    /** Path -> printable value. Only paths that resolved. */
    values: Record<string, string>;
    /** Paths whose device answered but whose value is missing. */
    missing: string[];
    /** Paths Charlie cannot resolve at all (unknown namespace, bad grammar). */
    unsupported: string[];
}

const DEVICE_PREFIX = 'external.devices.';
const TIMERS_PREFIX = 'external.timers.';
const COOK_PREFIX = 'external.cook.';

/** The device firmware caps a variable value at 96 bytes; stay under it. */
const VALUE_MAX = 90;

function clipValue(value: string): string {
    return value.length <= VALUE_MAX ? value : `${value.slice(0, VALUE_MAX - 3)}...`;
}

/**
 * Timer cards the rack prints: three live ones, then the last three rings.
 *
 * Kept in step with the page itself by the cross-check in `vars.test.ts` — the
 * template cannot import this file (`cook/session.ts` imports the template, so
 * the edge would close a cycle), and the test asserts that the paths resolved
 * here are exactly the ones the bundle declares.
 */
const TIMER_LIVE_ROWS = 3;
const TIMER_DONE_ROWS = 3;

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** `4:32`, `1:02:03` — a countdown as the panel prints it. */
export function clockOf(remainingMs: number): string {
    const total = Math.max(0, Math.round(Number(remainingMs) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return hours
        ? `${hours}:${pad2(minutes)}:${pad2(seconds)}`
        : `${minutes}:${pad2(seconds)}`;
}

/**
 * `00:04:32` — a countdown, or the duration a timer was set for, as a card
 * prints it.
 *
 * Every card of the rack prints a time, unused slots included, so the digits
 * never shift width between publishes; hours are padded for the same reason.
 */
export function clockHms(remainingMs: number): string {
    const total = Math.max(0, Math.round(Number(remainingMs) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

/**
 * The `external.timers.*` values.
 *
 * The device has no repeater widget and cannot iterate a list, so each timer
 * card is two variables of its own, a time over a name, and a slot that is not
 * in use still resolves its time (`00:00:00`) so the rack never reflows.
 * Values are plain text on purpose: formatting is free here, the panel does no
 * arithmetic.
 *
 * `summary` is the one-line form the 3.5" panel shows, and it only ever carries
 * **live** timers: a finished one has nothing left to count down. A finished
 * card shows what the timer was set for, not what is left of it.
 */
export function timerValues(): Record<string, string> {
    const live = listTimers();
    const done = lastFinishedTimers().slice(0, TIMER_DONE_ROWS);

    const liveTexts = live
        .slice(0, TIMER_LIVE_ROWS)
        .map((timer) => `${timer.label || 'Minuteur'} ${clockOf(timer.remainingMs)}`);

    const values: Record<string, string> = {
        'external.timers.summary': clipValue(liveTexts.join(' · ')),
        'external.timers.count': String(live.length),
    };

    for (let i = 0; i < TIMER_LIVE_ROWS; i += 1) {
        const timer = live[i];
        values[`external.timers.time${i + 1}`] = clockHms(timer ? timer.remainingMs : 0);
        // With nothing live and nothing rung the rack would be six blank cards:
        // say so once, in the first one, where the cook looks first.
        const hint = i === 0 && !timer && done.length === 0;
        values[`external.timers.name${i + 1}`] = clipValue(
            hint ? 'Aucun minuteur' : timer ? timer.label || 'Minuteur' : ''
        );
    }

    for (let i = 0; i < TIMER_DONE_ROWS; i += 1) {
        const timer = done[i];
        // The countdown is over: the card shows what the timer was set for,
        // until a newer ring takes the slot.
        const name = timer
            ? timer.label || `Minuteur ${shortDuration(timer.durationMs)}`
            : '';
        values[`external.timers.doneTime${i + 1}`] = clockHms(timer ? timer.durationMs : 0);
        values[`external.timers.doneName${i + 1}`] = clipValue(name);
    }

    return values;
}

/**
 * The live `external.cook.*` values of one device.
 *
 * The title is what the home page shows as "Recette en cours"; with no session
 * it says so explicitly, because an unresolved binding would print the raw
 * `{{path}}` on the panel.
 */
export function cookValues(mac?: string): Record<string, string> {
    const session = getSession(mac);
    if (!session) {
        return {
            'external.cook.title': 'Aucune recette en cours',
            'external.cook.progress': '',
        };
    }
    return {
        'external.cook.title': clipValue(session.title),
        'external.cook.progress': `${session.stepIndex + 1}/${session.steps.length}`,
    };
}

/** `external.devices.Chambre.state.level` -> `{ name: 'Chambre', path: 'state.level' }`. */
export function parseDeviceVarPath(
    varPath: string
): { name: string; path: string } | null {
    if (!varPath.startsWith(DEVICE_PREFIX)) {
        return null;
    }
    const rest = varPath.slice(DEVICE_PREFIX.length);
    const dot = rest.indexOf('.');
    if (dot <= 0 || dot === rest.length - 1) {
        return null;
    }
    return { name: rest.slice(0, dot), path: rest.slice(dot + 1) };
}

/** Render a resolved value the way the device would print it. */
function printable(value: unknown): string {
    if (value === null) return 'null';
    if (value === undefined) return '';
    if (typeof value === 'number') {
        return Number.isInteger(value) ? String(value) : String(value);
    }
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
}

export interface ResolveVarsOptions {
    /** Canonical MAC of the device asking, for its cooking session. */
    mac?: string;
}

/**
 * Resolve a batch of variable paths.
 *
 * `core.*` paths are device-local and are reported as `unsupported` when they
 * arrive here — the device should never ask, but a buggy bundle should not make
 * the whole request fail.
 */
export async function resolveVars(
    paths: string[],
    options: ResolveVarsOptions = {}
): Promise<ResolvedVars> {
    const result: ResolvedVars = { values: {}, missing: [], unsupported: [] };
    const unique = Array.from(new Set(paths.map((p) => String(p).trim()))).filter(
        Boolean
    );

    // Built once per batch: a page binds fourteen timer paths and two cook
    // paths, and listing the timers once per request is cheap.
    let timers: Record<string, string> | undefined;
    let cook: Record<string, string> | undefined;

    for (const varPath of unique) {
        if (varPath.startsWith(TIMERS_PREFIX)) {
            timers = timers ?? timerValues();
            const value = timers[varPath];
            if (value === undefined) {
                result.unsupported.push(varPath);
            } else {
                result.values[varPath] = value;
            }
            continue;
        }

        if (varPath.startsWith(COOK_PREFIX)) {
            cook = cook ?? cookValues(options.mac);
            const value = cook[varPath];
            if (value === undefined) {
                result.unsupported.push(varPath);
            } else {
                result.values[varPath] = value;
            }
            continue;
        }

        const parsed = parseDeviceVarPath(varPath);
        if (!parsed) {
            result.unsupported.push(varPath);
            continue;
        }
        const entry = await loadDevice(parsed.name);
        if (!entry) {
            result.missing.push(varPath);
            continue;
        }
        const value = resolveDeviceProperty(entry, parsed.path);
        if (value === undefined) {
            result.missing.push(varPath);
            continue;
        }
        result.values[varPath] = printable(value);
    }

    return result;
}
