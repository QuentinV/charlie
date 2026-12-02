import { listTimers } from '../../skills/timers/service';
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

/** `4:32`, `1:02:03` — a countdown as the panel prints it. */
export function clockOf(remainingMs: number): string {
    const total = Math.max(0, Math.round(Number(remainingMs) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const pad = (value: number) => String(value).padStart(2, '0');
    return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/**
 * The live `external.timers.*` values.
 *
 * `summary` is one line for a strip ("Pates 4:32 · Four 12:10"), `lines` is the
 * same list one timer per line for the timers page. Both are plain text on
 * purpose: the device has no way to iterate a list, and formatting is free here.
 */
export function timerValues(): Record<string, string> {
    const timers = listTimers();
    const lines = timers
        .slice(0, 3)
        .map((timer) => `${timer.label || 'Minuteur'} ${clockOf(timer.remainingMs)}`);
    return {
        'external.timers.summary': clipValue(lines.join(' · ')),
        'external.timers.lines': clipValue(lines.join('\n')),
        'external.timers.count': String(timers.length),
    };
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
