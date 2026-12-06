/**
 * A written recipe, normalized: what the household typed is what gets stored, and
 * the only things thrown away are the two a recipe cannot do without (a title, an
 * ingredient) and the unit that stands behind no quantity.
 *
 * Pure — no database, no model, no site — so every rule below is about the shape
 * `Recipe` declares (`types.ts`), never about a source.
 */

// `uuid` v13 is ESM-only and Jest does not transform node_modules; `recipe.ts`
// reaches the shopping list, which mints ids. Nothing here touches one.
jest.mock('uuid', () => ({
    v4: () => '00000000-0000-4000-8000-000000000001',
    v7: () => '00000000-0000-7000-8000-000000000001',
}));

jest.mock('../../../core/db', () => ({ cs: {} }));

import {
    MAX_INGREDIENTS,
    MAX_RECIPE_TIME_S,
    normalizeRecipeDraft,
} from '../draft';

/** The smallest recipe the form accepts. */
const minimal = { title: 'Crêpes', ingredients: [{ name: 'farine' }] };

describe('what a hand-written recipe keeps', () => {
    test('rows are trimmed, and the empty ones are not a line', () => {
        const recipe = normalizeRecipeDraft({
            title: '  Crêpes  ',
            ingredients: [
                { name: ' farine ', quantity: 250, unit: ' g ' },
                { name: '   ' },
                {},
                { name: 'sel', note: ' une pincée ' },
            ],
            steps: ['  Mélanger  ', '', '   '],
        });

        expect(recipe.title).toBe('Crêpes');
        expect(recipe.ingredients).toEqual([
            { name: 'farine', quantity: 250, unit: 'g' },
            { name: 'sel', note: 'une pincée' },
        ]);
        expect(recipe.steps).toEqual(['Mélanger']);
    });

    test('a known unit is canonicalized, an unknown one is kept as written', () => {
        const recipe = normalizeRecipeDraft({
            title: 'Tarte',
            ingredients: [
                { name: 'sucre', quantity: 100, unit: 'grammes' },
                { name: 'crème', quantity: 2, unit: 'cuillères à soupe' },
                { name: 'citron', quantity: 1, unit: 'zeste' },
            ],
        });

        expect(recipe.ingredients.map((i) => i.unit)).toEqual([
            'g',
            'c. à soupe',
            // The vocabulary does not know it, but it is the household's word:
            // unlike a model's guess, it describes this dish.
            'zeste',
        ]);
    });

    test('a unit only ever exists behind a quantity', () => {
        const recipe = normalizeRecipeDraft({
            title: 'Salade',
            ingredients: [
                { name: 'sel', unit: 'g' },
                { name: 'poivre', quantity: 0, unit: 'pincée' },
                { name: 'huile', quantity: '2', unit: 'c. à soupe' },
            ],
        });

        expect(recipe.ingredients).toEqual([
            { name: 'sel' },
            { name: 'poivre' },
            { name: 'huile', quantity: 2, unit: 'c. à soupe' },
        ]);
    });

    test('a quantity a human typed is a number ("1,5"), and never a negative one', () => {
        const recipe = normalizeRecipeDraft({
            title: 'Sauce',
            ingredients: [
                { name: 'lait', quantity: '1,5', unit: 'L' },
                { name: 'farine', quantity: -20 },
                { name: 'beurre', quantity: 'beaucoup' },
                { name: 'muscade', quantity: 1.25 },
            ],
        });

        expect(recipe.ingredients).toEqual([
            { name: 'lait', quantity: 1.5, unit: 'L' },
            { name: 'farine' },
            { name: 'beurre' },
            { name: 'muscade', quantity: 1.25 },
        ]);
    });

    test('times are seconds, clamped to a day, and 0 when not given', () => {
        const recipe = normalizeRecipeDraft({
            ...minimal,
            prepTimeS: '900',
            cookTimeS: 999999999,
        });

        expect(recipe.prepTimeS).toBe(900);
        expect(recipe.cookTimeS).toBe(MAX_RECIPE_TIME_S);
        expect(normalizeRecipeDraft(minimal).prepTimeS).toBe(0);
    });

    test('the yield is whole people, and absent when it says neither', () => {
        const four = normalizeRecipeDraft({
            ...minimal,
            estimatedFor: { persons: 4.9, quantity: 12, name: ' crêpes ' },
        });
        expect(four.estimatedFor).toEqual({
            persons: 4,
            quantity: 12,
            name: 'crêpes',
        });

        // `0` is the skill's "the source does not say" marker: nothing to store.
        expect(
            normalizeRecipeDraft({ ...minimal, estimatedFor: { persons: 0 } })
                .estimatedFor
        ).toBeUndefined();
    });

    test('steps are optional, and the caps hold', () => {
        const many = normalizeRecipeDraft({
            ...minimal,
            ingredients: Array.from(
                { length: MAX_INGREDIENTS + 20 },
                (_, i) => ({ name: `ingrédient ${i}` })
            ),
        });

        expect(many.ingredients).toHaveLength(MAX_INGREDIENTS);
        expect(normalizeRecipeDraft(minimal).steps).toEqual([]);
    });

    test('the tab may post the record it holds, envelope and all', () => {
        const recipe = normalizeRecipeDraft({
            id: 'abc',
            recipe: { title: 'Crêpes', ingredients: [{ name: 'farine' }] },
            actions: ['add-to-shopping'],
        });

        expect(recipe).toEqual({
            title: 'Crêpes',
            prepTimeS: 0,
            cookTimeS: 0,
            ingredients: [{ name: 'farine' }],
            steps: [],
        });
    });
});

describe('what a hand-written recipe cannot be', () => {
    test('a recipe needs a title', () => {
        expect(() =>
            normalizeRecipeDraft({ title: '   ', ingredients: [{ name: 'sel' }] })
        ).toThrow(/title/);
        expect(() => normalizeRecipeDraft({})).toThrow(/title/);
    });

    test('a recipe needs an ingredient, even when rows were sent', () => {
        expect(() => normalizeRecipeDraft({ title: 'Vide' })).toThrow(
            /ingredient/
        );
        expect(() =>
            normalizeRecipeDraft({
                title: 'Vide',
                ingredients: [{ name: '' }, { quantity: 3, unit: 'g' }],
            })
        ).toThrow(/ingredient/);
    });
});