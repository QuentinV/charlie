/**
 * Case/accent/punctuation folding, shared by the whole NLU.
 *
 * Its own module so the language data (`french/`) can normalize at load without
 * importing `utils.ts` — which imports `french/`. `utils.ts` re-exports it, so
 * every existing caller keeps working unchanged.
 */
export function normalize(str: string) {
    return (
        str
            .toLowerCase()
            // Handle accent
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            // replace(/(\p{L})\1{2,}/gu, "$1") // collapse 3+ repeated letters
            .replace(/[.,;:!?]/g, '')
            // Treat hyphens / apostrophes as plain separators so that
            // "est-ce que" / "peux-tu" / "non c'est" match their trigger
            // written with spaces ("est ce que" / "peux tu" / "non c'est").
            .replace(/[-–—'’]/g, ' ')
            // Collapse the extra whitespaces created above
            .replace(/\s+/g, ' ')
            .trim()
    );
}
