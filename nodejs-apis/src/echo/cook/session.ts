/**
 * The cooking session of one Echo.
 *
 * A session is a live thing, not a record — exactly like `skills/timers`: it is
 * opened when a recipe is picked, it advances with the cook, it is closed when
 * the dish is done, and a restart forgets it. What the screen must keep (the
 * recap of the last dish) is *baked into the published bundle*, so it survives
 * a reboot from the SPIFFS cache without any storage here.
 *
 * The key is the device's canonical MAC. Voice turns arrive with an IP, so
 * `resolveSessionKey()` in `echo/cook/index.ts` maps one to the other before
 * calling in.
 */
import { RecipeEstimatedFor, RecipeIngredient, RecipeRecord } from '../../types';
import { splitSteps } from '../../skills/cook/steps';

/**
 * Step budget of one cooking session.
 *
 * Kept here now that the C++ screen renders the session directly: the limit
 * only bounds how many steps `splitSteps` merges into a handful of screens.
 */
export const COOK_MAX_STEPS = 24;

/** The recipe being cooked, as the session exposes it (no database types). */
export interface CookRecipeDetail {
    id: string;
    title: string;
    summary?: string;
    steps: string[];
    ingredients: RecipeIngredient[];
    estimatedFor?: RecipeEstimatedFor;
    prepTimeS?: number;
    cookTimeS?: number;
}

/** One line of the finished recap. `ms` is absent for an instant step. */
export interface CookRecapStep {
    text: string;
    ms?: number;
}

/** What a finished dish took, step by step, plus its timers and notes. */
export interface CookRecap {
    recipeId: string;
    title: string;
    /** Wall-clock time from opening the recipe to finishing it. */
    totalMs: number;
    steps: CookRecapStep[];
    timers: { label?: string; ms: number }[];
    /** What the cook said along the way ("j'ai ajoute les oignons"). */
    notes: string[];
}

/** One timer launched from the cooking pages or by voice. */
export interface CookTimerNote {
    label?: string;
    ms: number;
    at: number;
}

/** What the cook said while cooking ("j'ai ajoute les oignons"). */
export interface CookNote {
    text: string;
    at: number;
}

export interface CookSession {
    /** Canonical MAC of the Echo. */
    key: string;
    recipeId: string;
    title: string;
    /** Steps as the pages show them (already merged to the page budget). */
    steps: string[];
    ingredients: RecipeIngredient[];
    estimatedFor?: RecipeEstimatedFor;
    stepIndex: number;
    startedAt: number;
    /** When each step was first shown; sparse, filled as the cook advances. */
    reachedAt: number[];
    timers: CookTimerNote[];
    notes: CookNote[];
    finishedAt?: number;
}

/** Notes and timers kept per session (the recap shows the last few). */
const MAX_NOTES = 20;
const MAX_TIMERS = 12;

const sessions = new Map<string, CookSession>();

/**
 * Socket address -> session key.
 *
 * A voice turn only knows the IP it arrived from; the touch UI only knows the
 * MAC. Linking both here makes `getSessionByEchoIp()` a Map lookup instead of a
 * database read on every utterance.
 */
const ipByKey = new Map<string, string>();

/** Canonical form of an address (`::ffff:1.2.3.4` and `[1.2.3.4]` included). */
export function ipKey(ip?: string | null): string {
    let raw = String(ip ?? '')
        .trim()
        .toLowerCase();
    if (raw.startsWith('[') && raw.endsWith(']')) {
        raw = raw.slice(1, -1);
    }
    if (raw.startsWith('::ffff:')) {
        raw = raw.slice(7);
    }
    return raw;
}

/** Normalise the key so a MAC typed with dashes still matches. */
export function sessionKey(key?: string | null): string {
    const raw = String(key ?? '')
        .trim()
        .toLowerCase();
    if (!raw) return '';
    // A dashed MAC is the same device as the colon form; an IP id (the fallback
    // for firmware that reports no MAC) must keep its separators.
    return /^([0-9a-f]{2}-){5}[0-9a-f]{2}$/.test(raw) ? raw.replace(/-/g, ':') : raw;
}

export function getSession(key?: string | null): CookSession | undefined {
    const id = sessionKey(key);
    return id ? sessions.get(id) : undefined;
}

/**
 * The session of the device that spoke from `ip`.
 *
 * Memory only: the index is filled when a session opens (the UI action knows
 * both identities) and by `resolveSessionKey()` the first time a device speaks.
 */
export function getSessionByEchoIp(ip?: string | null): CookSession | undefined {
    const key = ipByKey.get(ipKey(ip));
    return key ? sessions.get(key) : undefined;
}

/** Remember that the device at `ip` is the one behind `key`. */
export function linkSessionIp(
    key: string | null | undefined,
    ip?: string | null
): void {
    const id = sessionKey(key);
    const address = ipKey(ip);
    if (id && address) {
        ipByKey.set(address, id);
    }
}

/** Every live session (diagnostics, REST). */
export function listSessions(): CookSession[] {
    return [...sessions.values()].sort((a, b) => b.startedAt - a.startedAt);
}

/** How many sessions are live (the turn pipeline short-circuits on 0). */
export function sessionCount(): number {
    return sessions.size;
}

/**
 * Start (or restart) the session of a device on one recipe.
 *
 * Re-opening the same recipe restarts the clock instead of keeping the old one:
 * picking a recipe again means "let's cook it", not "resume yesterday".
 *
 * `ip` links the socket address the device is speaking from, so the voice path
 * can find the session without a settings lookup (`getSessionByEchoIp`).
 */
export function openSession(
    key: string | null | undefined,
    record: RecipeRecord,
    now = Date.now(),
    ip?: string | null
): CookSession | undefined {
    const id = sessionKey(key);
    if (!id || !record?._id) return undefined;

    const steps = splitSteps(record.recipe?.steps ?? [], COOK_MAX_STEPS);
    const session: CookSession = {
        key: id,
        recipeId: record._id,
        title: record.recipe?.title ?? record.summary ?? 'Recette',
        steps,
        ingredients: record.recipe?.ingredients ?? [],
        estimatedFor: record.recipe?.estimatedFor,
        stepIndex: 0,
        startedAt: now,
        reachedAt: steps.length ? [now] : [],
        timers: [],
        notes: [],
    };
    sessions.set(id, session);
    linkSessionIp(id, ip);
    return session;
}

/** Move to a step (clamped). The first time a step is shown is what it costs. */
export function syncStep(
    key: string | null | undefined,
    index: number,
    now = Date.now()
): CookSession | undefined {
    const session = getSession(key);
    if (!session || session.steps.length === 0) return session;

    const target = Math.min(
        Math.max(Math.trunc(Number.isFinite(index) ? index : 0), 0),
        session.steps.length - 1
    );
    session.stepIndex = target;
    if (session.reachedAt[target] === undefined) {
        session.reachedAt[target] = now;
    }
    return session;
}

/** Close the session and stamp the end of the dish. */
export function finishSession(
    key: string | null | undefined,
    now = Date.now()
): CookSession | undefined {
    const session = getSession(key);
    if (!session) return undefined;
    session.finishedAt = now;
    if (session.steps.length && session.reachedAt[session.steps.length - 1] === undefined) {
        session.reachedAt[session.steps.length - 1] = now;
    }
    return session;
}

/** Forget the session (the "Accueil"/"Quitter" button). */
export function closeSession(key: string | null | undefined): boolean {
    const id = sessionKey(key);
    if (!id) return false;
    for (const [address, linked] of [...ipByKey]) {
        if (linked === id) {
            ipByKey.delete(address);
        }
    }
    return sessions.delete(id);
}

/** Remember a timer started during the dish, for the recap. */
export function addTimerNote(
    key: string | null | undefined,
    timer: CookTimerNote
): void {
    const session = getSession(key);
    if (!session) return;
    session.timers.push(timer);
    if (session.timers.length > MAX_TIMERS) {
        session.timers.splice(0, session.timers.length - MAX_TIMERS);
    }
}

/** Remember what the cook said ("j'ai ajoute les oignons"). */
export function addNote(
    key: string | null | undefined,
    text: string,
    now = Date.now()
): void {
    const session = getSession(key);
    const cleaned = String(text ?? '').trim();
    if (!session || !cleaned) return;
    session.notes.push({ text: cleaned, at: now });
    if (session.notes.length > MAX_NOTES) {
        session.notes.splice(0, session.notes.length - MAX_NOTES);
    }
}

/* --------------------------------------------------------------- rendering */

/** The recipe as the screen and the voice tools need it (no database here). */
export function activeRecipe(session?: CookSession): CookRecipeDetail | undefined {
    if (!session) return undefined;
    return {
        id: session.recipeId,
        title: session.title,
        steps: session.steps,
        ingredients: session.ingredients,
        estimatedFor: session.estimatedFor,
    };
}

/** Time spent on `index`: until the next step that was actually reached. */
function stepDuration(session: CookSession, index: number): number {
    const from = session.reachedAt[index];
    if (from === undefined) return 0;

    let to = session.finishedAt ?? Date.now();
    for (let next = index + 1; next < session.steps.length; next++) {
        const reached = session.reachedAt[next];
        if (reached !== undefined) {
            to = reached;
            break;
        }
    }
    return to > from ? to - from : 0;
}

/**
 * The recap page's data: what the dish cost, step by step, plus the timers that
 * were used and what the cook said along the way.
 */
export function buildRecap(session: CookSession): CookRecap {
    const end = session.finishedAt ?? Date.now();
    return {
        recipeId: session.recipeId,
        title: session.title,
        totalMs: Math.max(0, end - session.startedAt),
        steps: session.steps.map((text, index) => ({
            text,
            ms: stepDuration(session, index),
        })),
        timers: session.timers.map((timer) => ({
            ...(timer.label ? { label: timer.label } : {}),
            ms: timer.ms,
        })),
        notes: session.notes.map((note) => note.text),
    };
}

/**
 * The recipe, injected into the LLM's context while a session is live.
 *
 * "Combien de temps on cuit les oignons ?" is not an intent: it is a question
 * about the dish in progress, and the only way to answer it is to tell the
 * model what is being cooked. Returns `undefined` outside a session so the
 * prompt stays exactly as it was.
 */
export function renderSessionContext(session?: CookSession): string | undefined {
    if (!session || session.steps.length === 0) return undefined;

    const step = session.steps[session.stepIndex] ?? '';
    const next = session.steps[session.stepIndex + 1];
    const ingredients = session.ingredients
        .map((ingredient) => ingredient.name)
        .filter(Boolean)
        .join(', ');

    return [
        `The user is cooking "${session.title}" right now.`,
        `Current step ${session.stepIndex + 1}/${session.steps.length}: ${step}`,
        next ? `Next step: ${next}` : 'This is the last step.',
        ingredients ? `Ingredients: ${ingredients}.` : '',
        'Answer questions about this recipe, using its own steps and ingredients.',
    ]
        .filter(Boolean)
        .join(' ');
}

/** Drop every session (tests: the registry is module state). */
export function resetCookForTest(): void {
    sessions.clear();
    ipByKey.clear();
}