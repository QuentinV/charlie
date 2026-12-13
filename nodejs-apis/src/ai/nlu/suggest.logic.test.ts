import { suggest } from './suggest.logic';

/**
 * The completion ranking: what the house already knows, ordered by what the person
 * is most likely to mean — and **never generated**, so every row is a sentence that
 * exists somewhere.
 */
describe('suggest', () => {
    it('completes the sentence being typed', () => {
        const out = suggest('coche le la', {
            vocabulary: ['coche le lait', 'vide la liste'],
        });

        expect(out.map((s) => s.text)).toEqual(['coche le lait']);
        // Opening the candidate is the strongest match.
        expect(out[0].score).toBe(1);
        expect(out[0].source).toBe('vocabulary');
    });

    it('finds the word anywhere in the sentence, like a search box', () => {
        const out = suggest('lait', { vocabulary: ['coche le lait'] });

        expect(out.map((s) => s.text)).toEqual(['coche le lait']);
        // …but it is not finishing the sentence, so it ranks below a prefix.
        expect(out[0].score).toBe(0.8);
    });

    it('prefers finishing a sentence over finding a word inside one', () => {
        const out = suggest('mets le', {
            vocabulary: ['mets le son à 30', 'remets le minuteur', 'vide la liste'],
        });

        expect(out[0].text).toBe('mets le son à 30');
        expect(out[0].score).toBe(1);
    });

    it('counts a sentence once, under its strongest source', () => {
        const out = suggest('allume', {
            vocabulary: ['allume la lumière du salon'],
            history: [{ text: 'allume la lumière du salon', count: 3 }],
        });

        expect(out.length).toBe(1);
        expect(out[0].source).toBe('history');
        expect(out[0].uses).toBe(3);
    });

    it('puts this person’s own habits first', () => {
        const out = suggest('mets', {
            vocabulary: ['mets le son à 30', 'mets la clim à 22'],
            history: [
                { text: 'mets la clim à 22', count: 5 },
                { text: 'mets le son à 30', count: 1 },
            ],
        });

        expect(out.map((s) => s.text)).toEqual([
            'mets la clim à 22',
            'mets le son à 30',
        ]);
    });

    it('suggests the names the house actually has', () => {
        const out = suggest('lampe', { names: ['Lampe du bureau'] });

        expect(out.map((s) => s.text)).toEqual(['Lampe du bureau']);
        expect(out[0].source).toBe('name');
    });

    it('gives nothing for an empty draft, or for nothing close', () => {
        expect(suggest('', { vocabulary: ['coche le lait'] })).toEqual([]);
        expect(suggest('zzz', { vocabulary: ['coche le lait'] })).toEqual([]);
    });

    it('honours the limit, keeping the best', () => {
        const vocabulary = [
            'allume la lumière du salon',
            'allume la lumière de la cuisine',
            'allume la lampe du bureau',
        ];

        const out = suggest('allume la', { vocabulary }, 2);
        expect(out.length).toBe(2);
        // Shortest first among equals: less to read.
        expect(out[0].text).toBe('allume la lampe du bureau');
    });
});
