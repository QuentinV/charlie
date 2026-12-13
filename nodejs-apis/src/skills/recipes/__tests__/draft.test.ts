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
    MAX_RECIPE_IMAGE_BYTES,
    MAX_RECIPE_TIME_S,
    normalizeRecipeDraft,
    normalizeRecipeImage,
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

/**
 * The photo is the one part of a written recipe that is not a `Recipe` field: it
 * rides in the request envelope (`{recipe: {...}, imageData}`), and the three
 * states a client may send are what make an edit safe — an untouched title never
 * carries a picture with it, and a removed one really disappears.
 */
describe('the household photo of a recipe', () => {
    /** A data URL of `bytes` bytes of JPEG. */
    const jpeg = (bytes: number) =>
        `data:image/jpeg;base64,${Buffer.alloc(bytes).toString('base64')}`;

    test('absent, removed and replaced are three different instructions', () => {
        // Not sent: the store keeps what it has (the tab sets the field only
        // when the photo was touched).
        expect(normalizeRecipeImage(undefined)).toBeUndefined();
        // Sent empty: the record goes back to having no photo of its own.
        expect(normalizeRecipeImage(null)).toBeNull();
        expect(normalizeRecipeImage('')).toBeNull();
        // Sent a photo: the canonical data URL of those bytes.
        expect(normalizeRecipeImage(jpeg(64))).toBe(jpeg(64));
    });

    test('the format is a closed set of the three a browser draws', () => {
        expect(normalizeRecipeImage('data:image/png;base64,AAAA')).toBe(
            'data:image/png;base64,AAAA'
        );
        expect(normalizeRecipeImage('data:image/webp;base64,AAAA')).toBe(
            'data:image/webp;base64,AAAA'
        );
        // An SVG is not a photo, and it is the one image format a browser runs.
        expect(() =>
            normalizeRecipeImage('data:image/svg+xml;base64,PHN2Zz4=')
        ).toThrow(/JPEG, PNG or WebP/);
        // A remote URL is not a household photo: `imageUrl` is what carries the
        // page's own picture.
        expect(() =>
            normalizeRecipeImage('https://assets.afcdn.com/poulet.jpg')
        ).toThrow(/data URL/);
        expect(() => normalizeRecipeImage(42)).toThrow(/data URL/);
    });

    test('the bytes are capped, at the cap itself and not below it', () => {
        expect(() =>
            normalizeRecipeImage(jpeg(MAX_RECIPE_IMAGE_BYTES + 1))
        ).toThrow(/too big/);
        expect(
            normalizeRecipeImage(jpeg(MAX_RECIPE_IMAGE_BYTES))
        ).toBe(jpeg(MAX_RECIPE_IMAGE_BYTES));
    });
});