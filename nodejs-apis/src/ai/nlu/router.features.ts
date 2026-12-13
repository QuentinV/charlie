/**
 * Features of the workspace router, shared by the trainer and the runtime so
 * the two can never disagree about what a sentence looks like.
 *
 * Two views of the same utterance:
 *   * **word unigrams** — what it says ("coche", "lait", "liste");
 *   * **character trigrams** of the folded string — how it is spelled, because
 *     the input is ASR output and typos/mishearings are the norm.
 *
 * Everything is hashed into a fixed vocabulary (feature hashing): the model
 * stays small and needs no vocabulary file to load.
 */

/** Bucket count of the hashed feature space. */
export const ROUTER_VOCAB = 4096;

/** Fold a sentence: lowercase, unaccented, punctuation to single spaces. */
export function foldRouterText(value: unknown): string {
    return String(value ?? '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** FNV-1a 32-bit, mapped into the vocabulary. */
function hash(value: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < value.length; i++) {
        h ^= value.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0) % ROUTER_VOCAB;
}

/**
 * Hashed feature ids of a sentence, **with repeats** (a Naive Bayes counts how
 * many times a feature occurs, so duplicates are meaningful, not noise).
 */
export function routerFeatures(text: string): number[] {
    const folded = foldRouterText(text);
    if (!folded) return [];

    const ids: number[] = [];

    for (const word of folded.split(' ')) {
        if (word) ids.push(hash(`w:${word}`));
    }

    // Padded so the first and last characters get their own trigrams.
    const padded = ` ${folded} `;
    for (let i = 0; i + 3 <= padded.length; i++) {
        ids.push(hash(`c:${padded.slice(i, i + 3)}`));
    }

    return ids;
}
