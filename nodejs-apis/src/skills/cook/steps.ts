/**
 * Cooking-session logic that needs no clock, no socket and no database.
 *
 * A `Recipe` stores its steps as plain sentences (`Recipe.steps: string[]`), so
 * two things the UI needs must be derived from the text:
 *
 *   * **how long a step takes** — "Laissez mijoter 10 minutes" is what turns a
 *     sentence into a timer, and a recipe that says nothing simply has none;
 *   * **which ingredient a sentence is about** — what lets a spoken "j'ai ajoute
 *     les oignons" advance the right step instead of guessing.
 *
 * Everything here is pure and unit-tested (`steps.test.ts`).
 */
import { RecipeEstimatedFor, RecipeIngredient } from '../../types';

/** Characters outside Latin-1 that have an obvious printable replacement. */
const SUBSTITUTIONS: { [char: string]: string } = {
    '\u2018': "'",
    '\u2019': "'",
    '\u201A': "'",
    '\u201B': "'",
    '\u201C': '"',
    '\u201D': '"',
    '\u201E': '"',
    '\u201F': '"',
    '\u2012': '-',
    '\u2013': '-',
    '\u2014': '-',
    '\u2015': '-',
    '\u2026': '...',
    '\u2022': '-',
    '\u00A0': ' ',
    '\u0153': 'oe',
    '\u0152': 'Oe',
    '\u00E6': 'ae',
    '\u00C6': 'Ae',
    '\u00F8': 'o',
    '\u00D8': 'O',
    '\u00DF': 'ss',
    '\u0142': 'l',
    '\u0141': 'L',
    '\u0111': 'd',
    '\u0110': 'D',
    '\u0131': 'i',
    '\u0130': 'I',
    '\u015F': 's',
    '\u015E': 'S',
    '\u011F': 'g',
    '\u011E': 'G',
    '\u00D7': 'x',
    '\u00F7': '/',
};

/**
 * Fold text into Latin-1, single line, no control characters.
 *
 * Accented Latin-1 letters (`é`, `à`, `ç`, `°`) are kept. Anything else is
 * transliterated when it has an ASCII form (`’` → `'`, `œ` → `oe`, `–` → `-`)
 * and replaced by `?` otherwise.
 */
export function latin1Safe(input: unknown): string {
    let out = '';
    for (const char of String(input ?? '')) {
        const code = char.codePointAt(0) ?? 0;
        if (code === 9 || code === 10 || code === 13) {
            out += ' ';
            continue;
        }
        if (code < 0x20 || code === 0x7f) {
            continue;
        }
        const mapped = SUBSTITUTIONS[char];
        if (mapped !== undefined) {
            out += mapped;
            continue;
        }
        if (code <= 0xff) {
            out += char;
            continue;
        }
        // Last resort: strip combining marks so `ū` becomes `u`, `ñ` stays (it
        // is Latin-1), `①` becomes `?`.
        const folded = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (folded && folded !== char && /^[\x20-\x7E]+$/.test(folded)) {
            out += folded;
            continue;
        }
        out += '?';
    }
    return out;
}

/** The 24 h ceiling of a single timer (`skills/timers/service.logic.ts`). */
const MAX_MS = 24 * 3600 * 1000;

/** "1 h 30", "1h30mn", "2 heures 15" — hours plus minutes in one go. */
const HOUR_MINUTES =
    /(\d{1,2})\s*(?:h|heures?|hrs?)\s*(\d{1,2})\s*(?:min|mins?|mn|minutes?)\b/gi;

/** "1 h 30" with the minutes unit left implicit (very common in recipes). */
const HOUR_BARE_MINUTES = /(\d{1,2})\s*(?:h|heures?|hrs?)\s*(\d{1,2})\b/gi;

/** A single quantity and unit: "10 minutes", "45 s", "2 heures". */
const DURATION =
    /(\d{1,3}(?:[.,]\d{1,2})?)\s*(heures?|hrs?|h|minutes?|mins?|mn|secondes?|secs?|s)\b/gi;

const UNIT_MS: { [unit: string]: number } = {
    h: 3600 * 1000,
    heure: 3600 * 1000,
    heures: 3600 * 1000,
    hr: 3600 * 1000,
    hrs: 3600 * 1000,
    min: 60 * 1000,
    mins: 60 * 1000,
    mn: 60 * 1000,
    minute: 60 * 1000,
    minutes: 60 * 1000,
    s: 1000,
    sec: 1000,
    secs: 1000,
    seconde: 1000,
    secondes: 1000,
};

/** Fold a sentence for matching: lowercase, unaccented, punctuation to spaces. */
export function foldSentence(value: unknown): string {
    return latin1Safe(value)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Every duration written in a step, in milliseconds and in text order.
 *
 * "Faites revenir 5 minutes puis laissez mijoter 1 h 30" gives
 * `[300000, 5400000]`. Values beyond the 24 h timer ceiling are dropped: a
 * recipe that says "36 heures" is not something the kitchen timer can ring.
 */
export function stepDurations(text: unknown): number[] {
    const source = latin1Safe(text);
    const found: number[] = [];
    let rest = source;

    // Hours + minutes first, and consume them so `10 minutes` inside `1 h 10
    // minutes` is not counted twice.
    rest = rest.replace(HOUR_MINUTES, (_match, hours: string, minutes: string) => {
        found.push(Number(hours) * 3600 * 1000 + Number(minutes) * 60 * 1000);
        return ' ';
    });
    rest = rest.replace(HOUR_BARE_MINUTES, (_match, hours: string, minutes: string) => {
        found.push(Number(hours) * 3600 * 1000 + Number(minutes) * 60 * 1000);
        return ' ';
    });

    DURATION.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = DURATION.exec(rest)) !== null) {
        const amount = Number(match[1].replace(',', '.'));
        const unit = UNIT_MS[match[2].toLowerCase()];
        if (!Number.isFinite(amount) || !unit || amount <= 0) {
            continue;
        }
        found.push(Math.round(amount * unit));
    }

    return found.filter((ms) => ms > 0 && ms <= MAX_MS);
}

/**
 * The duration a step's timer should use: the longest one mentioned.
 *
 * A step often quotes a short action and a long wait ("dorez 2 minutes, puis
 * enfournez 25 minutes"); the long one is the timer the cook actually wants.
 */
export function primaryDurationMs(text: unknown): number | undefined {
    const durations = stepDurations(text);
    return durations.length ? Math.max(...durations) : undefined;
}

/** 5400000 -> "1 h 30", 600000 -> "10 min", 45000 -> "45 s". */
export function shortDuration(ms: number): string {
    const total = Math.max(0, Math.round(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    if (hours && minutes) return `${hours} h ${minutes}`;
    if (hours) return `${hours} h`;
    if (minutes) return `${minutes} min`;
    return `${seconds} s`;
}

/** `4.5` -> "4,5", `200` -> "200": the French form a printed recipe uses. */
export function formatQuantity(quantity?: number): string {
    if (quantity === undefined || quantity === null || !Number.isFinite(quantity)) {
        return '';
    }
    const rounded = Math.round(quantity * 100) / 100;
    return Number.isInteger(rounded)
        ? String(rounded)
        : String(rounded).replace('.', ',');
}

/** One ingredient as a single printable line: "200 g - Farine (tamisée)". */
export function ingredientLine(ingredient: RecipeIngredient): string {
    const quantity = formatQuantity(ingredient.quantity);
    const unit = ingredient.unit ? ` ${ingredient.unit}` : '';
    const amount = `${quantity}${unit}`.trim();
    const note = ingredient.note ? ` (${ingredient.note})` : '';
    const name = String(ingredient.name ?? '').trim();
    return amount ? `${amount} - ${name}${note}` : `${name}${note}`;
}

/** "Pour 4 personnes" when the recipe says, otherwise `undefined`. */
export function estimatedForLine(estimated?: RecipeEstimatedFor): string | undefined {
    if (!estimated) return undefined;
    if (estimated.persons) return `Pour ${estimated.persons} personnes`;
    if (estimated.quantity) {
        return `Pour ${estimated.quantity}${estimated.name ? ` ${estimated.name}` : ''}`;
    }
    return undefined;
}

/**
 * The step a sentence is about: the index of the ingredient whose name (or
 * last word) appears in it, or -1.
 *
 * Matching is folded and longest-first, so "oignons jaunes" wins over "oignons"
 * when both are on the list. It is a *hint*, never a permission: the caller
 * decides whether an unknown sentence advances anything.
 */
export function matchIngredient(
    text: unknown,
    ingredients: RecipeIngredient[]
): number {
    const haystack = foldSentence(text);
    if (!haystack) return -1;
    const words = new Set(haystack.split(' '));

    /** Words that describe a link, not a food ("pommes **de** terre"). */
    const FILLERS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'au', 'aux', 'en', 'et']);

    let best = -1;
    let bestLength = 0;
    (ingredients ?? []).forEach((ingredient, index) => {
        const name = foldSentence(ingredient.name);
        if (!name) return;
        const significant = name
            .split(' ')
            .filter((word) => word.length >= 3 && !FILLERS.has(word));
        const hit =
            haystack.includes(name) ||
            (significant.length > 0 && significant.some((word) => words.has(word)));
        if (hit && name.length > bestLength) {
            best = index;
            bestLength = name.length;
        }
    });
    return best;
}

/** Clamp a 0-based step index into `[0, total - 1]`. */
export function clampStep(index: number, total: number): number {
    if (total <= 0) return 0;
    if (!Number.isFinite(index)) return 0;
    return Math.min(Math.max(Math.trunc(index), 0), total - 1);
}

/**
 * Fit a recipe's steps into at most `limit` screens.
 *
 * A long recipe cannot get one page per step, so the tail is merged into the
 * last screen instead of being dropped, which keeps every instruction
 * reachable (the C++ panel renders the merged list directly).
 */
export function splitSteps(steps: string[], limit: number): string[] {
    const clean = (steps ?? [])
        .map((step) => String(step ?? '').trim())
        .filter(Boolean);
    if (limit <= 0 || clean.length <= limit) {
        return clean;
    }
    const head = clean.slice(0, limit - 1);
    const tail = clean.slice(limit - 1);
    return [
        ...head,
        `Suite (etapes ${limit} a ${clean.length}) : ${tail.join(' / ')}`,
    ];
}