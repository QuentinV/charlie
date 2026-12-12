import {
    CLAUSE_OPENERS,
    CONTINUATION_OPENERS,
    CONTINUATION_PARTICLES,
    DISCOURSE_ONLY,
    INTENTS_CONFIG as config,
    IntentConfig,
    LEADING_ARTICLE,
    LEAD_INS,
    NUMBER_WORDS,
    TRAILING_POLITENESS,
} from './french';
import {
    compareTwoStrings,
    isFillingWord,
    normalize,
    normalizeAndSplit,
} from './utils';

/** One intent, either global or scoped to a skill context. */
export interface IntentEntry {
    name: string;
    config: IntentConfig;
    /** True for `contexts.<name>.intents`, false for the global `intents`. */
    scoped: boolean;
}

export interface Intent {
    name: string;
    freeText?: string;
    /** Match score, 1 when the trigger matched exactly (opt-in, see below). */
    confidence?: number;
    /**
     * The `starts` entry that matched. Opt-in with `withConfidence`, like the
     * score: it exists so the trace can say *why* an utterance landed on an
     * intent — a fuzzy win on a generic verb is how a phrase nobody declared
     * silently becomes data (`text` slots: an item, a query, a label).
     */
    trigger?: string;
    slots?: { [key: string]: string };
}

/** An intent with its free text, without slots (the router's raw answer). */
export interface IntentMatch {
    name: string;
    freeText?: string;
    confidence: number;
}

/** IntentMatch plus the length of the matched trigger (used for tie-breaks). */
interface ScoredMatch extends IntentMatch {
    /** The `starts` entry that won, so a caller can report *why*. */
    trigger: string;
    triggerLength: number;
    /** The intent definition that matched, for slot extraction. */
    config: IntentConfig;
    /** True when it came from a context (it wins an exact tie, see below). */
    scoped: boolean;
}

const THRESHOLD = 0.75;

/**
 * Remove the given phrases (word-aligned, accent/case insensitive) from the
 * beginning (fromStart=true) or the end (fromStart=false) of a raw sentence,
 * preserving the original casing/accents of the remaining text.
 */
function stripPhrases(raw: string, phrases: string[], fromStart: boolean) {
    let cur = raw;
    let changed = true;
    while (changed) {
        changed = false;
        for (const phrase of phrases) {
            const np = normalize(phrase);
            const ncur = normalize(cur);
            if (!np) continue;
            if (fromStart) {
                if (ncur === np) {
                    cur = '';
                    changed = true;
                    break;
                }
                if (ncur.startsWith(`${np} `)) {
                    const count = np.split(/\s+/).length;
                    cur = cur.trim().split(/\s+/).slice(count).join(' ').trim();
                    changed = true;
                    break;
                }
            } else {
                if (ncur === np) {
                    cur = '';
                    changed = true;
                    break;
                }
                if (ncur.endsWith(` ${np}`)) {
                    const count = np.split(/\s+/).length;
                    const parts = cur.trim().split(/\s+/);
                    cur = parts.slice(0, parts.length - count).join(' ').trim();
                    changed = true;
                    break;
                }
            }
        }
    }
    return cur;
}

/**
 * Drop a trailing destination phrase from a slot value ("lait à la liste de
 * courses" → "lait"). Word-aligned and accent-insensitive like `stripPhrases`,
 * and applied **before** the filling words take the article out of the phrase —
 * otherwise "à la liste" loses its "la" and stops being recognisable as a phrase.
 *
 * The phrases are the **matched intent's own `ends:`**, never a global list: only
 * the intents that own a destination strip one, so a text slot that legitimately
 * ends with those words keeps them.
 */
export function stripDestinationPhrases(
    raw: string,
    phrases: string[]
): string {
    let cur = raw.trim();
    let changed = true;
    while (changed) {
        changed = false;
        const ncur = normalize(cur);
        for (const phrase of phrases) {
            const np = normalize(phrase);
            if (!np) continue;
            if (ncur === np) {
                cur = '';
                changed = true;
                break;
            }
            if (ncur.endsWith(` ${np}`)) {
                const count = np.split(/\s+/).length;
                const parts = cur.trim().split(/\s+/);
                cur = parts.slice(0, parts.length - count).join(' ').trim();
                changed = true;
                break;
            }
        }
    }
    return cur;
}

/**
 * Cut the tail of a free-text value that has run into the **next clause**.
 *
 * A value ends where the following slot's clause begins, and the word that opened
 * that clause is left behind. Three shapes, all measured on real utterances:
 *
 *   "mets la clim du salon **à 22**"          → the number slot took 22, "salon a" stayed
 *   "ferme le volet du bureau **à 30**"       → nothing took 30, "bureau a 30" stayed
 *   "mets le minuteur des pâtes **à 5 min**"   → "pâtes a" stayed
 *
 * The cut is safe because a **name** is never followed by a number there: "salle
 * **à** manger" keeps its "à", which is the case that made the accent-in-the-
 * filling-words shortcut fail.
 */
export function stripClauseTail(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const words = trimmed.split(/\s+/);

    // A trailing opener is never part of a name — not even when it is the only
    // word left ("mets la clim **à** 22" left a room called "a"). The clause it
    // opened was consumed by another slot, so the value simply stops before it.
    let end = words.length;
    while (end > 0 && CLAUSE_OPENERS.includes(normalize(words[end - 1]))) {
        --end;
    }

    // An opener directly followed by a number opens a new clause: the value stops
    // before it. Never wipes the value (`i - 1 >= 1`), so "a 2 euros" is left as is.
    for (let i = end - 1; i >= 1; --i) {
        if (
            i - 1 >= 1 &&
            CLAUSE_OPENERS.includes(normalize(words[i - 1])) &&
            isNumberToken(words[i])
        ) {
            return words.slice(0, i - 1).join(' ');
        }
    }

    return words.slice(0, end).join(' ');
}

/** True for a digit or a French number word ("5", "2,5", "cinq"). */
function isNumberToken(word: string): boolean {
    const w = normalize(word);
    return /^\d/.test(w) || NUMBER_WORDS[w] !== undefined;
}

/**
 * Replace hyphens/apostrophes with spaces so raw word counts of an utterance
 * and of a trigger stay aligned ("est-ce que" / "non c'est" → plain words).
 */
function canonicalize(str: string): string {
    return str.replace(/[-–—'’]/g, ' ').replace(/\s+/g, ' ').trim();
}

interface PrefixMatch {
    score: number;
    remaining: string;
}

function matchScore(text: string, trigger: string): PrefixMatch | undefined {
    const textWords = text.trim().split(/\s+/);
    const triggerWords = canonicalize(trigger).split(/\s+/);
    if (textWords.length < triggerWords.length) {
        return;
    }

    const candidate = textWords.slice(0, triggerWords.length).join(' ');
    const score = compareTwoStrings(candidate, trigger);
    if (score < THRESHOLD) {
        return;
    }

    const remaining = textWords
        .slice(triggerWords.length)
        .join(' ')
        // Do not keep trailing punctuation as free text (`Bonjour !`)
        .replace(/[.,;:!?]+$/, '')
        .trim();

    return { score, remaining };
}

/**
 * The intents a turn can match: every global intent, then the intents of each
 * active skill context (unknown names are ignored, never thrown).
 *
 * Exported so the tie-break below can be tested on a synthetic table, without
 * adding a context to the shipped vocabulary just for a test.
 */
export function buildIntentTable(contexts?: string[]): IntentEntry[] {
    const table: IntentEntry[] = Object.keys(config.intents).map((name) => ({
        name,
        config: config.intents[name],
        scoped: false,
    }));

    for (const contextName of contexts ?? []) {
        const scoped = config.contexts?.[String(contextName ?? '').trim()]?.intents;
        if (!scoped) {
            continue;
        }
        for (const name of Object.keys(scoped)) {
            table.push({ name, config: scoped[name], scoped: true });
        }
    }

    return table;
}

/**
 * Score every (intent, trigger) candidate and keep the best match above the
 * threshold instead of the first one found. Exact matches score 1.0.
 *
 * Tie-breaks, in order: the better score, then the longest trigger (the most
 * specific intent wins, e.g. volumeDown's "baisse le volume" over
 * turnOffDevice's bare "baisse"), then a context-scoped intent over a global one
 * — a context is a deliberate narrowing, and an exact tie means the sentence is
 * legitimately ambiguous outside it.
 */
function extractIntent(text: string, table: IntentEntry[]): ScoredMatch | undefined {
    let best: ScoredMatch | undefined;
    const hasContext = table.some((entry) => entry.scoped);

    for (const entry of table) {
        for (const trigger of entry.config.starts) {
            const res = matchScore(text, trigger);
            if (!res) continue;
            if (hasContext && !entry.scoped && res.score < 1) continue;

            const triggerLength = canonicalize(trigger).split(/\s+/).length;
            if (best) {
                const better =
                    res.score > best.confidence ||
                    (res.score === best.confidence && triggerLength > best.triggerLength) ||
                    (res.score === best.confidence &&
                        triggerLength === best.triggerLength &&
                        entry.scoped &&
                        !best.scoped);
                if (!better) {
                    continue;
                }
            }

            const match: ScoredMatch = {
                name: entry.name,
                confidence: res.score,
                trigger,
                triggerLength,
                config: entry.config,
                scoped: entry.scoped,
            };
            if (res.remaining) {
                match.freeText = res.remaining;
            }
            best = match;
        }
    }

    return best;
}

/**
 * Search `words` for a synonym of `synonymKey` and remove the *exact* matched
 * span (word-aligned, so earlier/other words are never corrupted).
 */
function extractSynonyms(
    words: string[],
    synonymKey: string,
    threshold: number,
    filterFillingsWords = true
): { name: string; remainingWords: string[] } | undefined {
    const synonyms = config.synonyms?.[synonymKey];
    if (!synonyms || !words.length) {
        return;
    }

    // Search view: optionally drop filling words, keeping a map to the
    // original indices so we can remove the exact matched span.
    const viewWords: string[] = [];
    const viewIdx: number[] = [];
    for (let i = 0; i < words.length; ++i) {
        if (filterFillingsWords && isFillingWord(words[i])) {
            continue;
        }
        viewWords.push(words[i]);
        viewIdx.push(i);
    }

    for (const syn of synonyms) {
        const synWords = syn.split(/\s+/);
        if (viewWords.length < synWords.length) {
            continue;
        }
        for (let j = 0; j + synWords.length <= viewWords.length; ++j) {
            const cand = viewWords.slice(j, j + synWords.length);
            if (compareTwoStrings(cand.join(' '), syn) > threshold) {
                const matched = new Set(viewIdx.slice(j, j + synWords.length));
                const remainingWords = words.filter(
                    (_, idx) => !matched.has(idx)
                );
                return { name: synonymKey, remainingWords };
            }
        }
    }
}

/**
 * Extract the first number (digit or French number word) from `words`.
 */
function extractNumber(
    words: string[]
): { value: string; remainingWords: string[] } | undefined {
    for (let i = 0; i < words.length; ++i) {
        const w = words[i];
        if (/^[0-9]+([.,][0-9]+)?$/.test(w)) {
            return {
                value: w.replace(',', '.'),
                remainingWords: words.filter((_, idx) => idx < i || idx > i),
            };
        }
        if (NUMBER_WORDS[w]) {
            return {
                value: NUMBER_WORDS[w],
                remainingWords: words.filter((_, idx) => idx < i || idx > i),
            };
        }
    }
}

export interface FindIntentRequestOptions {
    /** When true, the returned intent carries a 0..1 confidence score. */
    withConfidence?: boolean;
    /**
     * Active skill contexts (`contexts.<name>` in `intents.yml`).
     *
     * Resolved per turn by `skills/index.ts`: a context only adds intents, it
     * never hides a global one.
     */
    contexts?: string[];
    /**
     * Entities the conversation is about (`{ text: 'lait' }`), used to fill a
     * slot declared `{ key, fromFocus }` that the utterance left empty.
     */
    focus?: Record<string, string>;
}

/**
 * Classify one utterance.
 *
 * Global intents are always candidates; the intents of the active `contexts`
 * are added on top (see `buildIntentTable`). Slots are resolved from the
 * matched intent's own definition, so a context can reuse the shared `slots`
 * and `synonyms` vocabulary.
 */
/**
 * Normalise an utterance for matching: strip lead-ins ("charlie, peux-tu…") and
 * trailing politeness, falling back to the whole sentence when only politeness
 * remains ("merci", "d'accord" must still match `thanks` / `confirm`).
 */
function prepared(text: string): string {
    const canonical = canonicalize(text);
    const stripped = stripPhrases(
        stripPhrases(canonical, LEAD_INS, true),
        TRAILING_POLITENESS,
        false
    );
    return stripped || canonical;
}

/**
 * Match one utterance against an explicit intent table, ignoring slots.
 *
 * `findIntent()` is the normal entry point; this one exists so the context
 * precedence rule can be used and tested without the shipped vocabulary.
 */
export function matchIntentIn(
    text: string,
    table: IntentEntry[]
): IntentMatch | undefined {
    const match = extractIntent(prepared(text), table);
    if (!match) {
        return undefined;
    }
    const result: IntentMatch = {
        name: match.name,
        confidence: match.confidence,
    };
    if (match.freeText !== undefined) {
        result.freeText = match.freeText;
    }
    return result;
}

export function findIntent(
    text: string,
    options?: FindIntentRequestOptions
): Intent | undefined {
    const prepped = prepared(text);
    const focus = options?.focus;

    const baseIntent = extractIntent(prepped, buildIntentTable(options?.contexts));
    if (!baseIntent) {
        return;
    }

    const withConfidence = !!options?.withConfidence;

    const intentConfig = baseIntent.config;
    // A slot declared `{ key, fromFocus }` can be filled by the focus alone, so
    // the utterance needs no free text ("coche" → the item at hand).
    const hasFocusSlot = (intentConfig.slots ?? []).some(
        (s) => typeof s !== 'string' && !!s.fromFocus
    );
    if (
        (baseIntent.freeText === undefined && !hasFocusSlot) ||
        !config.slots ||
        !intentConfig.slots?.length
    ) {
        const r: Intent = { name: baseIntent.name };
        if (baseIntent.freeText !== undefined) {
            r.freeText = baseIntent.freeText;
        }
        if (withConfidence) {
            r.confidence = baseIntent.confidence;
            r.trigger = baseIntent.trigger;
        }
        return r;
    }

    const intent: Intent = { name: baseIntent.name };
    if (baseIntent.freeText !== undefined) {
        intent.freeText = baseIntent.freeText;
    }
    if (withConfidence) {
        intent.confidence = baseIntent.confidence;
        intent.trigger = baseIntent.trigger;
    }

    let remainingWords = normalize(baseIntent.freeText ?? '').split(/\s+/);
    intent.slots = {};
    for (const declared of intentConfig.slots) {
        const slotKey = typeof declared === 'string' ? declared : declared.key;
        const slotConfig = config.slots[slotKey];
        if (!slotConfig) {
            continue;
        }
        if (slotConfig.type === 'number') {
            const num = extractNumber(remainingWords);
            if (num) {
                intent.slots[slotKey] = num.value;
                remainingWords = num.remainingWords;
            }
        } else if (slotConfig.type === 'synonym') {
            for (const synonymKey of slotConfig.keys) {
                const syn = extractSynonyms(
                    remainingWords,
                    synonymKey,
                    THRESHOLD,
                    slotConfig.filterFillingsWords !== false
                );
                if (syn) {
                    remainingWords = syn.remainingWords;
                    intent.slots[slotKey] = syn.name;
                    break;
                }
            }
        } else if (remainingWords.length) { 
            const joined = stripClauseTail(
                stripDestinationPhrases(
                    remainingWords.join(' '),
                    intentConfig.ends ?? []
                )
            );
            const value =
                slotConfig.filterFillingsWords === false
                    ? joined
                    : normalizeAndSplit(joined, true).join(' ');
            if (value) {
                intent.slots[slotKey] = value;
            }
        }
    }

    // Focus fallback: a slot the utterance left empty takes the value the
    // conversation is about ("coche" alone → the item the list is about).
    for (const declared of intentConfig.slots) {
        const key = typeof declared === 'string' ? declared : declared.key;
        const fromFocus =
            typeof declared === 'string' ? undefined : declared.fromFocus;
        if (fromFocus && intent.slots[key] === undefined) {
            const from = focus?.[fromFocus];
            if (from) intent.slots[key] = from;
        }
    }

    return intent;
}

/** The config of an intent, global or context-scoped, by name. */
export function intentConfigByName(name: string): IntentConfig | undefined {
    if (config.intents[name]) return config.intents[name];
    for (const ctx of Object.values(config.contexts ?? {})) {
        const found = ctx.intents?.[name];
        if (found) return found;
    }
    return undefined;
}

/**
 * The first trigger of an intent — its "verb". Used by the intent carry-over
 * ("et le salon aussi"): re-running `findIntent('<verb> <new target>')` reuses
 * the whole slot extraction instead of duplicating it here.
 */
export function firstTrigger(name: string): string | undefined {
    return intentConfigByName(name)?.starts?.[0];
}

/**
 * The remainder of a continuation phrase — `"et aussi du chocolat"` → `"du
 * chocolat"` — or `undefined` when the utterance is not one.
 *
 * A continuation is *spoken*: the user says "et", "aussi", "puis", "pareil".
 * That is the licence to replay the previous verb, and it is the same one the
 * old per-workspace `repeatLast` intent granted — except that this frame serves
 * **every** workspace instead of one table per workspace.
 *
 * Two things are never a continuation: a question ("et toi ?") and a remainder
 * that names nothing ("et alors").
 */
export function continuationTarget(text: string): string | undefined {
    if (text.includes('?')) return undefined;
    const prepped = prepared(text);
    const opener = CONTINUATION_OPENERS.find(
        (open) => prepped === open || prepped.startsWith(`${open} `)
    );
    if (!opener && !CONTINUATION_PARTICLES.includes(prepped.split(' ')[0])) {
        return undefined;
    }
    const rest = (opener ? prepped.slice(opener.length) : prepped).split(' ');
    const words = rest.filter((w) => w && !CONTINUATION_PARTICLES.includes(w));
    const names = words.filter(
        (w) => !DISCOURSE_ONLY.includes(w) && !isFillingWord(w)
    );
    return names.length ? words.join(' ') : undefined;
}

/**
 * The candidate utterances of a carry-over, in the order they are tried:
 *
 * 1. the remainder as spoken — the verb was there ("et **vide** la liste");
 * 2. the previous intent's trigger in front — the verb was implied;
 * 3. the same, with the remainder's own article removed ("et du lait" →
 *    "ajoute du lait", never "ajoute du du lait").
 *
 * A ladder, first match wins: the frame only ever *adds* a resolution where
 * there was none, so it cannot take a turn away from the classifier.
 */
export function carryOverCandidates(trigger: string, target: string): string[] {
    const bare = target.replace(LEADING_ARTICLE, '');
    return [
        target,
        `${trigger} ${target}`,
        ...(bare && bare !== target ? [`${trigger} ${bare}`] : []),
    ];
}

/** Every trigger of every intent (global and context-scoped), for tooling. */
export function allTriggers(): {
    intent: string;
    trigger: string;
    scoped: boolean;
}[] {
    const out: { intent: string; trigger: string; scoped: boolean }[] = [];
    for (const [name, cfg] of Object.entries(config.intents ?? {})) {
        for (const trigger of cfg.starts ?? []) {
            out.push({ intent: name, trigger, scoped: false });
        }
    }
    for (const ctx of Object.values(config.contexts ?? {})) {
        for (const [name, cfg] of Object.entries(ctx.intents ?? {})) {
            for (const trigger of cfg.starts ?? []) {
                out.push({ intent: name, trigger, scoped: true });
            }
        }
    }
    return out;
}