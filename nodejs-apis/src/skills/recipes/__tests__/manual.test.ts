/**
 * The composition, not the pieces: a recipe written in the tab becomes a library
 * record with the same shape an import and a scan produce, two hand-written
 * recipes stay two records, and an edit replaces the payload while leaving the
 * provenance alone.
 *
 * The validator has its own suite (`draft.test.ts`) and the store its own
 * (`store.test.ts`); what is asserted here is the wiring between them: identity,
 * the folds and summary the library searches and the voice speaks, and the fact
 * that an invalid draft writes nothing.
 */

jest.mock('uuid', () => {
    let next = 0;
    return {
        v4: () =>
            `00000000-0000-4000-8000-0000000002${String(++next).padStart(2, '0')}`,
        v7: () =>
            `00000000-0000-7000-8000-0000000002${String(++next).padStart(2, '0')}`,
    };
});

jest.mock('../../../manager/services/activities', () => ({
    log: jest.fn(),
}));

jest.mock('../../../core/db', () => {
    const state: { recipes: any[] } = { recipes: [] };

    const matches = (doc: any, query: any) =>
        Object.entries(query ?? {}).every(([key, value]: [string, any]) =>
            value && typeof value === 'object' && '$in' in value
                ? value.$in.includes(doc[key])
                : doc[key] === value
        );

    class Cursor {
        rows: any[];

        constructor(rows: any[]) {
            this.rows = [...rows];
        }

        sort(spec: any) {
            const key = Object.keys(spec ?? {})[0];
            if (key) {
                const dir = spec[key] === -1 ? -1 : 1;
                this.rows.sort((a, b) => ((a[key] ?? 0) - (b[key] ?? 0)) * dir);
            }
            return this;
        }

        limit(count: number) {
            this.rows = this.rows.slice(0, count);
            return this;
        }

        async toArray() {
            return this.rows;
        }
    }

    const recipes = {
        findOne: async (query: any) =>
            state.recipes.find((doc) => matches(doc, query)) ?? null,
        updateOne: async (query: any, patch: any, options?: any) => {
            const existing = state.recipes.find((doc) => matches(doc, query));
            if (existing) {
                Object.assign(existing, patch?.$set ?? {});
                // A cleared photo is removed with `$unset`, which a real Mongo
                // applies by deleting the field: mirror that here, or the stub
                // would keep a photo the store asked to drop.
                Object.keys(patch?.$unset ?? {}).forEach((key) => {
                    delete existing[key];
                });
                return { matchedCount: 1, modifiedCount: 1 };
            }
            if (options?.upsert) {
                state.recipes.push({ ...query, ...(patch?.$set ?? {}) });
                return { upsertedCount: 1 };
            }
            return { matchedCount: 0 };
        },
        find: (query: any = {}) =>
            new Cursor(state.recipes.filter((doc) => matches(doc, query))),
        deleteOne: async (query: any) => {
            const index = state.recipes.findIndex((doc) => matches(doc, query));
            if (index < 0) return { deletedCount: 0 };
            state.recipes.splice(index, 1);
            return { deletedCount: 1 };
        },
    };

    return { cs: { recipes }, __state: state };
});
import { Recipe } from '../../../types';
import { createManualRecipe, getRecipe, updateRecipe } from '../index';
import { upsertRecipe } from '../store';

const db = jest.requireMock('../../../core/db') as {
    __state: { recipes: any[] };
};

/** What the tab posts: the form's fields, ingredients as rows. */
const crepes = {
    title: 'Crêpes',
    estimatedFor: { persons: 4, quantity: 12, name: 'crêpes' },
    prepTimeS: 15 * 60,
    cookTimeS: 0,
    ingredients: [
        { name: 'farine', quantity: 250, unit: 'g' },
        { name: 'lait', quantity: 50, unit: 'cl' },
        { name: 'oeufs', quantity: 4 },
    ],
    steps: ['Mélanger la farine et les oeufs.', 'Ajouter le lait.'],
};

/** An imported record, provenance and all — what an edit must not touch. */
const imported = async () => {
    const recipe: Recipe = {
        title: 'Poulet basquaise',
        prepTimeS: 0,
        cookTimeS: 0,
        ingredients: [{ name: 'poulet' }],
        steps: [],
    };
    return upsertRecipe({
        sourceKey: 'marmiton:16969',
        source: 'marmiton',
        recipe,
        summary: 'Recette « Poulet basquaise ».',
        sourceUrl: 'https://www.marmiton.org/recettes/recette_16969.aspx',
        imageUrl: 'https://assets.afcdn.com/poulet.jpg',
        rating: { value: 4.7, count: 692 },
    });
};

beforeEach(() => {
    db.__state.recipes.length = 0;
});

describe('writing a recipe', () => {
    test('the record has the shape an import and a scan produce', async () => {
        const record = await createManualRecipe(crepes, { user: 'Quentin' });

        expect(record.source).toBe('manual');
        expect(record.sourceKey).toMatch(/^manual:/);
        expect(record.user).toBe('Quentin');
        // `Recipe` exactly: what the tab filled in, nothing else.
        expect(record.recipe).toEqual({
            title: 'Crêpes',
            estimatedFor: { persons: 4, quantity: 12, name: 'crêpes' },
            prepTimeS: 900,
            cookTimeS: 0,
            ingredients: [
                { name: 'farine', quantity: 250, unit: 'g' },
                { name: 'lait', quantity: 50, unit: 'cl' },
                { name: 'oeufs', quantity: 4 },
            ],
            steps: ['Mélanger la farine et les oeufs.', 'Ajouter le lait.'],
        });
        // The folds the library searches on (`foldName` folds case, accents and
        // French plurals: "Crêpes" → "crepe"), and the line the voice speaks.
        expect(record.titleFold).toBe('crepe');
        expect(record.ingredientsFold).toContain('farine');
        expect(record.summary).toContain('Recette « Crêpes » pour 4 personnes');
        expect(record.summary).toContain('3 ingrédients');
        expect(record.summary).toContain('2 étapes');
        expect(record.summary).toContain('15 min de préparation');
    });

    test('two hand-written recipes of the same title are two recipes', async () => {
        const first = await createManualRecipe(crepes);
        const second = await createManualRecipe({
            ...crepes,
            ingredients: [{ name: 'farine', quantity: 500, unit: 'g' }],
        });

        expect(db.__state.recipes).toHaveLength(2);
        expect(second._id).not.toBe(first._id);
        expect(second.sourceKey).not.toBe(first.sourceKey);
    });

    test('an invalid draft writes nothing', async () => {
        await expect(
            createManualRecipe({ title: '', ingredients: [] })
        ).rejects.toThrow(/title/);
        expect(db.__state.recipes).toEqual([]);
    });
});
describe('editing a stored recipe', () => {
    test('the payload is replaced, and the summary follows it', async () => {
        const record = await createManualRecipe(crepes);

        const edited = await updateRecipe(record._id, {
            ...crepes,
            title: 'Crêpes fines',
            ingredients: [{ name: 'farine', quantity: 200, unit: 'g' }],
        });

        expect(edited!._id).toBe(record._id);
        expect(edited!.sourceKey).toBe(record.sourceKey);
        expect(edited!.recipe.title).toBe('Crêpes fines');
        expect(edited!.recipe.ingredients).toEqual([
            { name: 'farine', quantity: 200, unit: 'g' },
        ]);
        // Recomputed, so a search finds the new title and never the old one.
        expect(edited!.titleFold).toBe('crepe fine');
        expect(edited!.summary).toContain('Recette « Crêpes fines »');
        expect(db.__state.recipes).toHaveLength(1);
        // The stored document is the edited one, not a stale copy.
        expect((await getRecipe(record._id))!.recipe.title).toBe('Crêpes fines');
    });

    test('an imported recipe keeps its provenance and its rating', async () => {
        const record = await imported();

        const edited = await updateRecipe(record._id, {
            title: 'Poulet basquaise maison',
            ingredients: [
                { name: 'poulet', quantity: 1, unit: 'kg' },
                { name: 'poivrons', quantity: 2 },
            ],
            steps: ['Faire mijoter.'],
        });

        expect(edited!.source).toBe('marmiton');
        expect(edited!.sourceKey).toBe('marmiton:16969');
        expect(edited!.sourceUrl).toContain('marmiton.org');
        expect(edited!.imageUrl).toContain('afcdn.com');
        // A rating is the page's, not the household's: the edit does not erase it.
        expect(edited!.rating).toEqual({ value: 4.7, count: 692 });
        expect(edited!.createdAt).toBe(record.createdAt);
        expect(edited!.summary).toContain('Notée 4,7/5 (692 avis).');
        expect(db.__state.recipes).toHaveLength(1);
    });

    test('an unknown id is undefined, and nothing is written', async () => {
        expect(await updateRecipe('nope', crepes)).toBeUndefined();
        expect(db.__state.recipes).toEqual([]);
    });

    test('an invalid edit leaves the stored recipe alone', async () => {
        const record = await createManualRecipe(crepes);

        await expect(
            updateRecipe(record._id, { title: 'Sans ingrédient' })
        ).rejects.toThrow(/ingredient/);
        expect((await getRecipe(record._id))!.recipe.title).toBe('Crêpes');
    });

    test('an invalid photo writes nothing at all', async () => {
        await expect(
            createManualRecipe(crepes, { image: 'https://example.com/x.jpg' })
        ).rejects.toThrow(/data URL/);
        expect(db.__state.recipes).toEqual([]);

        const record = await createManualRecipe(crepes);
        await expect(
            updateRecipe(record._id, crepes, { image: 'not an image' })
        ).rejects.toThrow(/data URL/);
        expect((await getRecipe(record._id))!.imageData).toBeUndefined();
    });
});

/**
 * The household's photo, from the tab's point of view: it is written with the
 * recipe, an edit that does not mention it keeps it (the form only sends the
 * field when the photo was touched), and "Retirer" removes it for good — an
 * imported recipe then shows its page's picture again, which the edit never
 * destroyed.
 */
describe('the household photo of a recipe', () => {
    const photo = 'data:image/jpeg;base64,cGhvdG8=';
    const other = 'data:image/jpeg;base64,b3RoZXI=';

    test('it is written with the record, and an edit keeps it untouched', async () => {
        const record = await createManualRecipe(crepes, { image: photo });
        expect(record.imageData).toBe(photo);

        const edited = await updateRecipe(record._id, {
            ...crepes,
            title: 'Crêpes fines',
        });

        expect(edited!.imageData).toBe(photo);
        expect((await getRecipe(record._id))!.imageData).toBe(photo);
    });

    test('it can be replaced, and the new one is the one stored', async () => {
        const record = await createManualRecipe(crepes, { image: photo });
        const edited = await updateRecipe(record._id, crepes, { image: other });

        expect(edited!.imageData).toBe(other);
        expect((await getRecipe(record._id))!.imageData).toBe(other);
    });

    test('removing it leaves the provenance alone', async () => {
        const record = await imported();
        expect(record.imageUrl).toContain('afcdn.com');

        const added = await updateRecipe(record._id, record.recipe, {
            image: photo,
        });
        expect(added!.imageData).toBe(photo);

        const removed = await updateRecipe(record._id, record.recipe, {
            image: null,
        });

        expect(removed!.imageData).toBeUndefined();
        // The page's own picture is provenance: it survives both gestures.
        expect(removed!.imageUrl).toContain('afcdn.com');
        expect(removed!.sourceUrl).toContain('marmiton.org');
        expect(removed!.rating).toEqual({ value: 4.7, count: 692 });
    });
});