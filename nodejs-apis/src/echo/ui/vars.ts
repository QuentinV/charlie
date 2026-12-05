import { shortDuration } from '../../skills/cook/steps';
import {
    FinishedTimer,
    lastFinishedTimers,
    listTimers,
    TIMER_HISTORY,
} from '../../skills/timers/service';
import { getSession } from '../cook/session';
import { loadDevice, resolveDeviceProperty } from '../screensUpdates';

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
 * Live timer rows the timers page prints (`external.timers.line1..3`).
 *
 * Kept in step with the page itself by the cross-check in `vars.test.ts` — the
 * template cannot import this file (`cook/session.ts` imports the template, so
 * the edge would close a cycle), and the test asserts that the paths resolved
 * here are exactly the ones the bundle declares.
 */
const TIMER_LIVE_ROWS = 3;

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
 * `12:34` — the wall clock of a ring, in the brain's local time.
 *
 * Hand-rolled rather than `toLocaleTimeString`: the panel wants a fixed
 * `HH:MM` whatever the locale, and a test must not depend on the CI machine's
 * ICU data.
 */
export function clockTime(at: number): string {
    const date = new Date(at);
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** A finished timer as one row: `Pates - fini 12:34`, or its delay unnamed. */
function finishedLine(timer: FinishedTimer): string {
    const name = timer.label || `Minuteur ${shortDuration(timer.durationMs)}`;
    return `${name} - fini ${clockTime(timer.firedAt)}`;
}

/**
 * The `external.timers.*` values.
 *
 * The device has no repeater widget and cannot iterate a list, so every row the
 * panel prints is its own variable — `line1..3` for the live timers and
 * `done1..5` for the last rings — and a row that does not exist is the empty
 * string (an empty span draws nothing). Values are plain text on purpose:
 * formatting is free here, the panel does no arithmetic.
 *
 * `summary` is one line for the strips on the home and step pages, and it only
 * ever carries **live** timers: a finished one has nothing left to count down.
 */
export function timerValues(): Record<string, string> {
    const live = listTimers();
    const done = lastFinishedTimers().slice(0, TIMER_HISTORY);

    const liveTexts = live
        .slice(0, TIMER_LIVE_ROWS)
        .map((timer) => `${timer.label || 'Minuteur'} ${clockOf(timer.remainingMs)}`);

    const values: Record<string, string> = {
        'external.timers.summary': clipValue(liveTexts.join(' · ')),
        'external.timers.count': String(live.length),
    };

    // With nothing live and nothing finished the page would be blank: say so
    // once, in the first live row.
    const rows = [...liveTexts];
    if (rows.length === 0 && done.length === 0) rows.push('Aucun minuteur');
    for (let i = 0; i < TIMER_LIVE_ROWS; i += 1) {
        values[`external.timers.line${i + 1}`] = clipValue(rows[i] ?? '');
    }

    for (let i = 0; i < TIMER_HISTORY; i += 1) {
        const timer = done[i];
        values[`external.timers.done${i + 1}`] = timer ? clipValue(finishedLine(timer)) : '';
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

    // Built once per batch: a page binds three timer paths and two cook paths,
    // and listing the timers five times per request would be wasteful.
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
