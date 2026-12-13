import { fuzzyWins, parseTraceLine, rankFuzzyWins } from './mine.logic';

/**
 * The miner's pure half: it reads the turn trace back to find phrasings nobody
 * declared. A **fuzzy** win on a `text` slot is that signature — the classifier
 * had to forgive the match, and the leftover became data.
 */
describe('parseTraceLine', () => {
    it('reads the text, the intent and the trigger that won', () => {
        expect(
            parseTraceLine(
                '"je cherches une recette de muffins" | via=intent | ' +
                    'intent=searchRecipe | contexts=[] | ctxWs=- | ' +
                    'match=<cherche moi une recette> 0.79 | focus() | router=-'
            )
        ).toEqual({
            text: 'je cherches une recette de muffins',
            intent: 'searchRecipe',
            trigger: 'cherche moi une recette',
            score: 0.79,
        });
    });

    it('ignores an exact win, a refusal, and a line with no match at all', () => {
        expect(
            parseTraceLine(
                '"ajoute du lait" | via=intent | intent=addShoppingItem | ' +
                    'match=<ajoute du> 1.00 | focus() | router=-'
            )
        ).toBeUndefined();
        expect(
            parseTraceLine('"et toi ?" | via=none | intent=- | focus() | router=-')
        ).toBeUndefined();
        expect(parseTraceLine('something else entirely')).toBeUndefined();
    });
});

describe('fuzzyWins', () => {
    it('keeps only the intents whose leftover becomes data', () => {
        const wins = fuzzyWins([
            '"ajoute ses ingredients" | via=intent | intent=addShoppingItem | ' +
                'match=<ajoute des> 0.78 | focus() | router=-',
            '"allume la lumierre du salon" | via=intent | intent=turnOnDevice | ' +
                'match=<allume> 0.82 | focus() | router=-',
        ]);

        // `turnOnDevice` resolves its room against the house and fails *loudly*
        // ("précise la pièce"); a `text` slot would have kept the leftover silently.
        expect(wins.map((w) => w.intent)).toEqual(['addShoppingItem']);
    });
});

describe('rankFuzzyWins', () => {
    it('folds the same phrasing said twice, most frequent first', () => {
        const win = (text: string, intent = 'addShoppingItem') => ({
            text,
            intent,
            trigger: 'ajoute des',
            score: 0.78,
        });

        const ranked = rankFuzzyWins([
            win('Ajoute ses ingredients'),
            win('ajoute ses ingredients'),
            win('mets les morceaux', 'setTimer'),
        ]);

        expect(ranked.length).toBe(2);
        expect(ranked[0].count).toBe(2);
        expect(ranked[0].win.text).toBe('Ajoute ses ingredients');
        expect(ranked[1].win.intent).toBe('setTimer');
    });
});