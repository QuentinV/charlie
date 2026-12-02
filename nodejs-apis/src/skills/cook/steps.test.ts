import {
    clampStep,
    estimatedForLine,
    foldSentence,
    formatQuantity,
    ingredientLine,
    matchIngredient,
    primaryDurationMs,
    shortDuration,
    splitSteps,
    stepDurations,
} from './steps';

describe('step durations', () => {
    it('reads minutes, seconds and hours', () => {
        expect(stepDurations('Laissez mijoter 10 minutes.')).toEqual([600000]);
        expect(stepDurations('Ajoutez 2 mins puis 45 secondes')).toEqual([120000, 45000]);
        expect(stepDurations('Enfournez 2 heures')).toEqual([7200000]);
    });

    it('understands the "1 h 30" forms without double counting', () => {
        expect(stepDurations('Laissez mijoter 1 h 30 minutes')).toEqual([5400000]);
        expect(stepDurations('Laissez mijoter 1h30mn')).toEqual([5400000]);
        expect(stepDurations('Laissez mijoter 1 h 30')).toEqual([5400000]);
        expect(stepDurations('Laissez mijoter 2 heures 15')).toEqual([8100000]);
    });

    it('keeps the order of the text', () => {
        expect(
            stepDurations('Faites revenir 5 minutes puis laissez mijoter 25 minutes.')
        ).toEqual([300000, 1500000]);
    });

    it('ignores sentences with no duration', () => {
        expect(stepDurations('Epluchez les pommes de terre.')).toEqual([]);
        expect(stepDurations('Pour 4 personnes')).toEqual([]);
        expect(stepDurations('')).toEqual([]);
    });

    it('picks the longest wait of a step as its timer', () => {
        expect(
            primaryDurationMs('Dorez 2 minutes, puis enfournez 45 minutes.')
        ).toBe(2700000);
        expect(primaryDurationMs('Melangez.')).toBeUndefined();
    });

    it('drops a duration the kitchen timer cannot ring', () => {
        expect(stepDurations('Laissez reposer 36 heures')).toEqual([]);
    });
});

describe('durations for the screen', () => {
    it('writes a short human duration', () => {
        expect(shortDuration(45 * 1000)).toBe('45 s');
        expect(shortDuration(10 * 60 * 1000)).toBe('10 min');
        expect(shortDuration(90 * 60 * 1000)).toBe('1 h 30');
        expect(shortDuration(2 * 3600 * 1000)).toBe('2 h');
    });
});

describe('ingredient lines', () => {
    it('prints quantity, unit, name and note', () => {
        expect(ingredientLine({ name: 'Farine', quantity: 200, unit: 'g' })).toBe(
            '200 g - Farine'
        );
        expect(
            ingredientLine({ name: 'Beurre', quantity: 0.5, unit: 'g', note: 'mou' })
        ).toBe('0,5 g - Beurre (mou)');
        expect(ingredientLine({ name: 'Sel' })).toBe('Sel');
    });

    it('formats a quantity the French way', () => {
        expect(formatQuantity(1.5)).toBe('1,5');
        expect(formatQuantity(3)).toBe('3');
        expect(formatQuantity(undefined)).toBe('');
    });

    it('says who the recipe is for', () => {
        expect(estimatedForLine({ persons: 4, quantity: 0 })).toBe('Pour 4 personnes');
        expect(estimatedForLine({ persons: 0, quantity: 12, name: 'crepes' })).toBe(
            'Pour 12 crepes'
        );
        expect(estimatedForLine(undefined)).toBeUndefined();
    });
});

describe('matching what the cook says', () => {
    const ingredients = [
        { name: 'Oignons jaunes' },
        { name: 'Creme fraiche' },
        { name: 'Ail' },
    ];

    it('folds accents and punctuation', () => {
        expect(foldSentence("J'ai ajouté les oignons !")).toBe('j ai ajoute les oignons');
    });

    it('finds the ingredient a sentence is about', () => {
        expect(matchIngredient("j'ai ajoute les oignons", ingredients)).toBe(0);
        expect(matchIngredient('verse la creme fraiche', ingredients)).toBe(1);
        expect(matchIngredient("j'ai ajoute l ail", ingredients)).toBe(2);
        expect(matchIngredient('je prechauffe le four', ingredients)).toBe(-1);
    });
});

describe('session arithmetic', () => {
    it('clamps a step index', () => {
        expect(clampStep(-3, 5)).toBe(0);
        expect(clampStep(9, 5)).toBe(4);
        expect(clampStep(2, 0)).toBe(0);
        expect(clampStep(Number.NaN, 5)).toBe(0);
    });

    it('merges the tail of a recipe that is too long for the page budget', () => {
        const steps = ['a', 'b', 'c', 'd', 'e'];
        expect(splitSteps(steps, 10)).toEqual(steps);
        const merged = splitSteps(steps, 3);
        expect(merged).toHaveLength(3);
        expect(merged[2]).toContain('Suite (etapes 3 a 5)');
        expect(merged[2]).toContain('c / d / e');
    });
});