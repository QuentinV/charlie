import {
    CLAUSE_OPENERS,
    CONTINUATION_PARTICLES,
    FILLING_WORDS,
    INTENTS_CONFIG,
    LEADING_ARTICLE,
    LEAD_INS,
    NUMBER_WORDS,
    PRONOUNS,
    TRAILING_POLITENESS,
} from './index';
import { normalize } from '../normalize';

/**
 * The language file, and the one mistake it exists to prevent: an entry that can
 * never match, because the engine compares `normalize()`d text. A literal `'à'`
 * used to sit in the filling words — unreachable — and the slot value came out
 * "lait a liste" instead of "lait".
 */
describe('french/config.yml', () => {
    it('normalizes every entry at load', () => {
        const lists = [
            ...LEAD_INS,
            ...TRAILING_POLITENESS,
            ...CONTINUATION_PARTICLES,
            ...CLAUSE_OPENERS,
            ...Array.from(FILLING_WORDS),
            ...Array.from(PRONOUNS),
        ];

        expect(lists.length).toBeGreaterThan(60);
        for (const word of lists) {
            expect(word).toBe(normalize(word));
        }
    });

    it('carries the facts that keep the engine honest', () => {
        // "salle à manger" is why there is deliberately no `a` filling word.
        expect(FILLING_WORDS.has('a')).toBe(false);
        // And the article a spoken target carries, as a compiled RegExp.
        expect(LEADING_ARTICLE.test('du chocolat')).toBe(true);
        expect(LEADING_ARTICLE.test('chocolat')).toBe(false);
        expect(NUMBER_WORDS.douze).toBe('12');
        // An agreement prefix, when something follows it.
        expect(LEAD_INS).toContain('ok');
    });

    it('loads the intents too — the folder is the only door to French data', () => {
        // A real intent, with its triggers.
        expect(INTENTS_CONFIG.intents.addShoppingItem.starts).toContain(
            'ajoute du'
        );

        // And the shared `ends:` list, which the YAML **anchor** resolves at load:
        // a broken alias would leave it undefined, and the destination would come
        // back into the item name ("lait a liste").
        expect(INTENTS_CONFIG.intents.addShoppingItem.ends).toContain(
            'a la liste de courses'
        );
        expect(INTENTS_CONFIG.intents.addRecipeIngredients.ends).toEqual(
            INTENTS_CONFIG.intents.addShoppingItem.ends
        );
    });
});
