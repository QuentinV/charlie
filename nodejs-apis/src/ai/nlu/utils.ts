import { compareTwoStrings as cts } from 'string-similarity';
import { FILLING_WORDS } from './french';
import { normalize } from './normalize';

// The folding is used all over the NLU and used to live here: re-exported so every
// caller keeps importing it from this file.
export { normalize };

/**
 * Is this word a filling word (an article or a preposition that carries no
 * meaning of its own)? The list itself lives with the rest of the language, in
 * `french/config.yml`.
 *
 * Accepts raw or already-normalized input (`'à'` answers like `'a'`).
 */
export function isFillingWord(word: string) {
    return FILLING_WORDS.has(normalize(word));
}

export function normalizeAndSplit(text: string, filterFillingsWords?: boolean) {
    let res = normalize(text).split(/\s+/);
    if (filterFillingsWords) {
        res = res.filter((s) => !FILLING_WORDS.has(s));
    }
    return res;
}

export function compareTwoStrings(a: string, b: string): number {
    return cts(normalize(a), normalize(b));
}
