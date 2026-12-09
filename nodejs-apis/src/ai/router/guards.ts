/**
 * Post-checks on what the router emitted.
 *
 * A 270M model is a good classifier and a mediocre bookkeeper: it picks the
 * right action, then occasionally invents a number or an ingredient. The rule of
 * this house is that **the model proposes and the code disposes** (the same
 * principle as the shopping list: nothing on a line is invented by the model),
 * so every call is coerced against the action table and then checked:
 *
 *   * an unknown action, an unparsable required value or a value outside its
 *     closed vocabulary is refused;
 *   * a number must be **backed by the utterance** — "mets un minuteur de 8
 *     minutes" may produce `minutes: 8`, but a hallucinated `minutes: 30` on
 *     "mets un minuteur" is refused, and the turn falls through instead of
 *     ringing at the wrong time;
 *   * a cooking step must stay inside the window (`step`, `step + 1`) and needs
 *     a live session, because "j'ai ajouté les oignons" with nobody cooking is
 *     not a progress update.
 *
 * Everything here is pure and unit-tested (`guards.test.ts`).
 */
import { RecipeIngredient } from '../../types';
import { foldSentence, matchIngredient, stepDurations } from '../../skills/cook/steps';
import { ParsedCall } from './parse';
import { RouterAction, findAction } from './schema';

/** The cooking session a turn runs inside, when one is live. */
export interface GuardSession {
    steps: string[];
    stepIndex: number;
    ingredients: RecipeIngredient[];
}

export interface GuardContext {
    /** What the person actually said (evidence for every number). */
    text: string;
    /** Live cooking session, if any. */
    session?: GuardSession;
}

export interface GuardRejection {
    ok: false;
    action: string;
    /**
     * Why the call was refused (`unknown-action`, `no-evidence:minutes`,
     * `out-of-range:level`…). Logged, and used by the caller to decide whether
     * to ask a question or fall through to the LLM.
     */
    reason: string;
}

export interface GuardAcceptance {
    ok: true;
    call: ParsedCall;
}

export type GuardOutcome = GuardAcceptance | GuardRejection;

/** Numbers written as digits, comma or dot decimal: `8`, `19,5`, `1.5`. */
export function digitsInText(text: unknown): number[] {
    const raw = String(text ?? '');
    const found: number[] = [];
    const re = /\d+(?:[.,]\d+)?/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(raw)) !== null) {
        const value = Number(match[0].replace(',', '.'));
        if (Number.isFinite(value)) found.push(value);
    }
    return found;
}

/** Words that are numbers in spoken French (folded: no accent, no case). */
const WORD_NUMBERS: { [word: string]: number } = {
    zero: 0,
    un: 1,
    une: 1,
    deux: 2,
    trois: 3,
    quatre: 4,
    cinq: 5,
    six: 6,
    sept: 7,
    huit: 8,
    neuf: 9,
    dix: 10,
    onze: 11,
    douze: 12,
    treize: 13,
    quatorze: 14,
    quinze: 15,
    seize: 16,
    vingt: 20,
    trente: 30,
    quarante: 40,
    cinquante: 50,
    soixante: 60,
    cent: 100,
    demi: 0.5,
};

/** Compounds a tokenizer would split (`dix-sept` folds to `dix sept`). */
const COMPOUND_NUMBERS: [RegExp, number][] = [
    [/dix\s+sept/, 17],
    [/dix\s+huit/, 18],
    [/dix\s+neuf/, 19],
    [/vingt\s+et\s+un(e)?/, 21],
    [/vingt\s+et\s+deux/, 22],
    [/soixante\s+dix/, 70],
    [/quatre\s+vingts?/, 80],
];

/** Numbers written as words in the utterance (`dix`, `dix-sept`, `demi`). */
export function wordsInText(text: unknown): number[] {
    const folded = foldSentence(text);
    if (!folded) return [];
    const found: number[] = [];

    for (const [pattern, value] of COMPOUND_NUMBERS) {
        if (pattern.test(folded)) found.push(value);
    }
    for (const word of folded.split(' ')) {
        const value = WORD_NUMBERS[word];
        if (value !== undefined) found.push(value);
    }
    return found;
}

/** Quarter-of-an-hour idioms: a duration with no number word in front. */
const WORD_DURATIONS: [RegExp, number][] = [
    [/\btrois\s+quarts\s+d\s*heures?\b/, 45],
    [/\bquart\s+d\s*heures?\b/, 15],
];

/**
 * Durations written in words, in minutes: "une heure" → 60, "dix minutes" → 10,
 * "une demi-heure" → 30, "un quart d heure" → 15.
 *
 * `stepDurations()` handles the written form ("1 h 30"); speech-to-text also
 * produces the spoken one, and a timer refused for a duration the person did say
 * is exactly the kind of false negative that would make the router useless.
 */
export function wordMinutesInText(text: unknown): number[] {
    const folded = foldSentence(text);
    if (!folded) return [];

    const out: number[] = [];
    for (const [pattern, value] of WORD_DURATIONS) {
        if (pattern.test(folded)) out.push(value);
    }

    const words = folded.split(' ');
    words.forEach((word, index) => {
        const value = WORD_NUMBERS[word];
        if (value === undefined) return;
        const next = words[index + 1] ?? '';
        if (/^heures?$/.test(next)) out.push(value * 60);
        else if (/^minutes?$/.test(next)) out.push(value);
        else if (next === 'h') out.push(value * 60);
        else if (next === 'mn') out.push(value);
    });

    return out;
}

/** True when `value` appears in the utterance, in any spoken form. */
export function numberMentioned(
    text: unknown,
    value: unknown,
    /** `minutes` also accepts a duration ("1 h 30", "une heure"). */
    kind?: 'minutes'
): boolean {
    const wanted = Number(value);
    if (!Number.isFinite(wanted)) return false;

    const near = (candidate: number) => Math.abs(candidate - wanted) < 0.01;
    if (digitsInText(text).some(near)) return true;
    if (wordsInText(text).some(near)) return true;
    if (kind === 'minutes') {
        if (wordMinutesInText(text).some(near)) return true;
        return stepDurations(text).some((ms) =>
            near(Math.round((ms / 60000) * 100) / 100)
        );
    }
    return false;
}

/** Coerce one declared parameter (`undefined` = drop it from the call). */
function coerceParam(param: any, value: unknown): unknown | undefined {
    if (value === undefined || value === null || value === '') return undefined;

    if (param.type === 'number') {
        const number = Number(String(value).replace(',', '.'));
        return Number.isFinite(number) ? number : undefined;
    }

    if (param.type === 'boolean') {
        if (typeof value === 'boolean') return value;
        const folded = foldSentence(value);
        if (['true', 'vrai', 'oui', 'yes', '1'].includes(folded)) return true;
        if (['false', 'faux', 'non', 'no', '0'].includes(folded)) return false;
        return undefined;
    }

    const text = String(value).trim();
    if (!text) return undefined;
    if (!param.enum) return text;

    // Closed vocabulary: the emitted value must be one of the declared ones
    // (compared folded, returned canonical).
    const folded = foldSentence(text);
    return param.enum.find((item: string) => foldSentence(item) === folded);
}

/**
 * Coerce the emitted arguments against the action table: unknown parameters are
 * dropped, closed vocabularies are enforced, and a missing required parameter
 * refuses the call (`missing:<name>`) so the caller can ask instead of acting on
 * a guess.
 */
function coerceArgs(
    action: RouterAction,
    args: { [key: string]: unknown }
): { value: { [key: string]: unknown } } | { error: string } {
    const value: { [key: string]: unknown } = {};

    for (const [name, param] of Object.entries(action.params ?? {})) {
        const coerced = coerceParam(param, args?.[name]);
        if (coerced === undefined) {
            if (param.required) return { error: `missing:${name}` };
            continue;
        }
        value[name] = coerced;
    }

    return { value };
}

/** A refused call, in the shape the caller logs and inspects. */
function reject(action: string, reason: string): GuardRejection {
    return { ok: false, action, reason };
}

/**
 * Check one parsed call.
 *
 * An accepted `call` carries the **coerced** arguments: dispatch never sees a raw
 * value, so a `"8"` string or a `"ON"` enum can never reach an executor.
 */
export function guardCall(call: ParsedCall, ctx: GuardContext): GuardOutcome {
    const action = findAction(call?.name);
    if (!action) return reject(String(call?.name ?? ''), 'unknown-action');

    const coerced = coerceArgs(action, call.args ?? {});
    if ('error' in coerced) return reject(action.name, coerced.error);

    const args = coerced.value;
    const text = String(ctx?.text ?? '');
    const problem = checkAction(action.name, args, ctx, text);
    if (problem) return reject(action.name, problem);

    return { ok: true, call: { name: action.name, args } };
}

/** Guard a whole answer, keeping the accepted calls in emitted order. */
export function guardCalls(
    calls: ParsedCall[],
    ctx: GuardContext
): { accepted: ParsedCall[]; rejected: GuardRejection[] } {
    const accepted: ParsedCall[] = [];
    const rejected: GuardRejection[] = [];
    // A small model repeats itself: the same call twice is one intent, never two
    // commands ("éteins la lumière" must not send `off` three times).
    const seen = new Set<string>();

    for (const call of calls ?? []) {
        const outcome = guardCall(call, ctx);
        if (outcome.ok) {
            // `args` is built in action-table order, so this key is stable.
            const key = `${outcome.call.name}:${JSON.stringify(outcome.call.args)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            accepted.push(outcome.call);
        }
        // `'reason' in outcome`: this project compiles without
        // `strictNullChecks`, where a boolean discriminant is not narrowed (see
        // `tools/actions/impl/timer.ts`).
        else if ('reason' in outcome) rejected.push(outcome);
    }

    return { accepted, rejected };
}

/**
 * The per-action rules. Returns a rejection reason, or `undefined` when the call
 * may run. A guard may also *rewrite* `args` — an empty `ask_llm.summary` is
 * filled with the utterance, an ingredient that belongs to no step is dropped —
 * which is why it receives the object itself.
 */
function checkAction(
    name: string,
    args: { [key: string]: unknown },
    ctx: GuardContext,
    text: string
): string | undefined {
    const action = String(args.action ?? args.kind ?? '');

    if (name === 'timer' && action === 'start') {
        const minutes = Number(args.minutes);
        if (!Number.isFinite(minutes)) return 'missing:minutes';
        if (minutes <= 0 || minutes > 24 * 60) return 'out-of-range:minutes';
        // A reminder nobody asked for is worse than a refused command: the
        // number must be in the sentence.
        if (!numberMentioned(text, minutes, 'minutes')) {
            return 'no-evidence:minutes';
        }
    }

    if (name === 'device_command' && args.level !== undefined) {
        const level = Number(args.level);
        if (!Number.isFinite(level) || level < 0 || level > 100) {
            return 'out-of-range:level';
        }
        if (!numberMentioned(text, level)) return 'no-evidence:level';
    }

    if (name === 'set_thermostat') {
        const temperature = Number(args.temperature);
        if (!Number.isFinite(temperature) || temperature < -10 || temperature > 40) {
            return 'out-of-range:temperature';
        }
        if (!numberMentioned(text, temperature)) {
            return 'no-evidence:temperature';
        }
    }

    if (name === 'shopping' && action === 'add') {
        if (!String(args.items ?? '').trim()) return 'missing:items';
    }

    if (name === 'recipes') {
        if (
            (action === 'search' || action === 'add_to_shopping') &&
            !String(args.query ?? '').trim()
        ) {
            return 'missing:query';
        }
    }

    // `play_music` deliberately accepts an empty query ("mets de la musique"):
    // resuming playback is a legitimate command, and the dispatcher asks the
    // Music Assistant either way.

    if (name === 'device_function' && !String(args.function ?? '').trim()) {
        return 'missing:function';
    }

    if (name === 'cook') {
        return checkCook(action, args, ctx);
    }

    return undefined;
}

/** Cooking progress needs a live session, and must not skip ahead. */
function checkCook(
    action: string,
    args: { [key: string]: unknown },
    ctx: GuardContext
): string | undefined {
    const session = ctx?.session;
    if (!session || !session.steps?.length) {
        // `start` is the only cooking action that works with no session.
        return action === 'start' ? undefined : 'no-session';
    }

    if (action === 'next' || action === 'finish') return undefined;

    if (args.step !== undefined) {
        const step = Number(args.step);
        // The model speaks 1-based step numbers (like the window) and the value
        // is **kept as spoken**: only the step on screen or the next one may be
        // claimed — jumping further ahead is how a cook loses their place. The
        // numbering is the consumer's business (`dispatch` advances by one).
        if (step - 1 < session.stepIndex || step - 1 > session.stepIndex + 1) {
            return 'out-of-range:step';
        }
    }

    if (args.ingredient !== undefined) {
        const ingredient = String(args.ingredient ?? '').trim();
        // An ingredient that is in no step is the cook narrating something else
        // ("j'ai ajouté de l'eau"): the note stays, the claim goes.
        if (
            ingredient &&
            matchIngredient(ingredient, session.ingredients ?? []) < 0
        ) {
            delete args.ingredient;
        }
    }

    return undefined;
}