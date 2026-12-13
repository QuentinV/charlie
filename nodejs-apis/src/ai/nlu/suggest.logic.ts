/**
 * The pure half of the input completion: given what is being typed and what the
 * house already knows, rank what the person probably means.
 *
 * **Nothing is generated.** Every suggestion is a sentence that exists somewhere —
 * the shipped corpus, a device/room name, or something this person already said.
 * That is what makes it safe to ship (no model, no invention) *and* what makes it
 * useful: it shows the vocabulary the house understands, which is the one thing a
 * new household cannot guess.
 *
 * Pure and IO-free: the caller hands the sources in (`ai/api.ts` reads them from
 * the corpus, the device registry and the activity log), so the ranking is
 * testable without a database.
 */
import { normalize } from './utils';

/** Where a suggestion comes from. */
export type SuggestionSource = 'history' | 'name' | 'vocabulary';

export interface Suggestion {
    /** The text to complete with (or to send). */
    text: string;
    source: SuggestionSource;
    /** 1 when the draft opens the candidate, 0.8 when its words are merely in order. */
    score: number;
    /** How often this person said it — 0 when unknown. */
    uses: number;
}

export interface SuggestSources {
    /** What this person already said (the activity log, per voice profile). */
    history?: { text: string; count: number }[];
    /** Device and room names — the words the house actually has. */
    names?: string[];
    /** The shipped vocabulary (the corpus lines, the intent triggers). */
    vocabulary?: string[];
}

/** Weakest first: a later source overwrites an earlier one for the same text. */
const STRENGTH: Record<SuggestionSource, number> = {
    vocabulary: 0,
    name: 1,
    history: 2,
};

/**
 * Does `draft` complete into `candidate`? Every word of the draft, **in order**,
 * must start a word of the candidate — so "coche le la" completes "coche le lait",
 * and a bare "lait" still finds it (the words are matched anywhere, like a search
 * box, because a person types the word they care about).
 *
 * `1` when the draft opens the candidate, `0.8` otherwise: finishing the sentence
 * you started always beats finding a word inside one.
 */
function matchScore(draftWords: string[], candidate: string): number {
    const candidateFolded = normalize(candidate);
    const words = candidateFolded.split(' ').filter(Boolean);
    if (!words.length || words.length < draftWords.length) return 0;

    let at = 0;
    for (const word of draftWords) {
        while (at < words.length && !words[at].startsWith(word)) {
            ++at;
        }
        if (at >= words.length) return 0;
        ++at;
    }

    return candidateFolded.startsWith(draftWords.join(' ')) ? 1 : 0.8;
}

/**
 * The ranked completions of a draft: at most `limit`, most useful first.
 *
 * Ranking, in order: how well it matches, then **this person's own habit**
 * (`uses`), then the shorter candidate (less to read), then the source
 * (history > name > vocabulary). The same sentence arriving from two sources counts
 * **once**, under the stronger one — a line this person said *is* also in the
 * vocabulary, and showing it twice is noise.
 */
export function suggest(
    draft: string,
    sources: SuggestSources,
    limit = 5
): Suggestion[] {
    const words = normalize(draft).split(' ').filter(Boolean);
    if (!words.length) return [];

    const byText = new Map<string, Suggestion>();
    const consider = (
        text: string | undefined,
        source: SuggestionSource,
        uses = 0
    ) => {
        const trimmed = (text ?? '').trim();
        if (!trimmed) return;

        const score = matchScore(words, trimmed);
        if (score === 0) return;

        const key = normalize(trimmed);
        const known = byText.get(key);
        if (known) {
            // Keep what is already there unless the new row is strictly stronger:
            // a stronger source, or the same source said more often.
            const keep =
                STRENGTH[known.source] > STRENGTH[source] ||
                (STRENGTH[known.source] === STRENGTH[source] &&
                    known.uses >= uses);
            if (keep) return;
        }
        byText.set(key, { text: trimmed, source, score, uses });
    };

    // Weakest source first: the precedence is the iteration order.
    for (const line of sources.vocabulary ?? []) consider(line, 'vocabulary');
    for (const name of sources.names ?? []) consider(name, 'name');
    for (const past of sources.history ?? []) {
        consider(past.text, 'history', past.count);
    }

    return [...byText.values()]
        .sort(
            (a, b) =>
                b.score - a.score ||
                b.uses - a.uses ||
                a.text.length - b.text.length ||
                STRENGTH[b.source] - STRENGTH[a.source]
        )
        .slice(0, limit);
}
