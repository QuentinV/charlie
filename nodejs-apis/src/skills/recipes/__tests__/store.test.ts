/**
 * The `recipes` collection: identity (an import twice is one record), folds,
 * ordering, search and delete. In-memory Mongo, same style as the shopping suite.
 */

// `uuid` v13 is ESM-only and Jest does not transform node_modules. A counter,
// because the store's identity depends on two records having distinct ids.
jest.mock('uuid', () => {
    let next = 0;
    return {
        v4: () => `00000000-0000-4000-8000-0000000000${String(++next).padStart(2, '0')}`,
        v7: () => `00000000-0000-7000-8000-0000000000${String(++next).padStart(2, '0')}`,
    };
});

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
                this.rows.sort(
                    (a, b) => ((a[key] ?? 0) - (b[key] ?? 0)) * dir
                );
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
            const index = state.recipes.findIndex((doc) =>
                matches(doc, query)
            );
            if (index < 0) return { deletedCount: 0 };
            state.recipes.splice(index, 1);
            return { deletedCount: 1 };
        },
    };

    return { cs: { recipes }, __state: state };
});

import { Recipe } from '../../../types';
import {
    RecipeRecordInput,
    deleteRecipe,
    findRecipeByTitle,
    getRecipe,
    isActable,
    listRecipes,
    matchRecipeByTitle,
    recipeSourceKey,
    savedSourceKeys,
    upsertRecipe,
} from '../store';

const db = jest.requireMock('../../../core/db') as {
    __state: { recipes: any[] };
};

function input(
    sourceKey: string,
    title: string,
    ingredients: string[] = ['tomate'],
    createdAt?: number
): RecipeRecordInput {
    const recipe: Recipe = {
        title,
        prepTimeS: 0,
        cookTimeS: 0,
        ingredients: ingredients.map((name) => ({ name })),
        steps: [],
    };
    return {
        sourceKey,
        source: 'marmiton',
        recipe,
        summary: `Recette « ${title} »`,
        ...(createdAt ? { createdAt } : {}),
    };
}

beforeEach(() => {
    db.__state.recipes.length = 0;
});

describe('identity: importing the same source twice is one record', () => {
    test('the first save creates the record, with its folds', async () => {
        const record = await upsertRecipe(
            input('marmiton:16969', 'Poulet basquaise', ['tomates', 'Oignons'])
        );

        expect(record._id).toBeTruthy();
        expect(record.titleFold).toBe('poulet basquaise');
        // Folded ingredient names, so the library searches a string.
        expect(record.ingredientsFold).toBe('tomate oignon');
        expect(db.__state.recipes).toHaveLength(1);
    });

    test('the second save updates in place', async () => {
        const first = await upsertRecipe(input('marmiton:16969', 'Poulet'));
        const second = await upsertRecipe(
            input('marmiton:16969', 'Poulet basquaise')
        );

        expect(db.__state.recipes).toHaveLength(1);
        expect(second._id).toBe(first._id);
        expect(second.createdAt).toBe(first.createdAt);
        expect(second.recipe.title).toBe('Poulet basquaise');
        expect(second.titleFold).toBe('poulet basquaise');
        expect((await getRecipe(first._id))!.recipe.title).toBe(
            'Poulet basquaise'
        );
    });

    test('another source is another record', async () => {
        await upsertRecipe(input('marmiton:1', 'Poulet'));
        await upsertRecipe(input('marmiton:2', 'Tarte'));
        expect(db.__state.recipes).toHaveLength(2);
    });

    test('the source key is derived from the source and its id', () => {
        expect(recipeSourceKey('marmiton', '16969')).toBe('marmiton:16969');
        expect(recipeSourceKey('scan', 'abc')).toBe('scan:abc');
    });
});

describe('the library', () => {
    beforeEach(async () => {
        await upsertRecipe(
            input('marmiton:1', 'Poulet basquaise', ['tomate'], 1000)
        );
        await upsertRecipe(
            input('marmiton:2', 'Pâte à crêpes', ['farine', 'lait'], 2000)
        );
    });

    test('newest first, capped by the limit', async () => {
        expect((await listRecipes()).map((r) => r.recipe.title)).toEqual([
            'Pâte à crêpes',
            'Poulet basquaise',
        ]);
        expect((await listRecipes({ limit: 1 }))).toHaveLength(1);
    });

    test('a query matches the folded title or an ingredient', async () => {
        // "crepes" finds "crêpes" (accents and case folded).
        expect((await listRecipes({ query: 'crepes' })).map((r) => r._id)).toEqual([
            db.__state.recipes.find((r: any) => r.sourceKey === 'marmiton:2')._id,
        ]);
        // "lait" is an ingredient of the crêpes only.
        expect(
            (await listRecipes({ query: 'lait' })).map((r) => r.recipe.title)
        ).toEqual(['Pâte à crêpes']);
        expect(await listRecipes({ query: 'introuvable' })).toEqual([]);
    });

    test('saved source keys mark what a search already knows', async () => {
        expect(
            await savedSourceKeys(['marmiton:1', 'marmiton:9'])
        ).toEqual(['marmiton:1']);
        expect(await savedSourceKeys([])).toEqual([]);
    });

    test('a spoken name resolves to the closest title', async () => {
        await upsertRecipe(
            input('marmiton:3', 'Poulet basquaise au Cookeo', ['tomate'], 3000)
        );

        // The exact title wins over a longer one containing it.
        expect((await findRecipeByTitle('Poulet basquaise'))!.sourceKey).toBe(
            'marmiton:1'
        );
        expect((await findRecipeByTitle('crepes'))!.sourceKey).toBe(
            'marmiton:2'
        );
        expect((await findRecipeByTitle('cookeo'))!.sourceKey).toBe(
            'marmiton:3'
        );
        expect(await findRecipeByTitle('ratatouille')).toBeUndefined();
        expect(await findRecipeByTitle('  ')).toBeUndefined();
    });

    test('a title the sentence contains is found (a voice says too much)', async () => {
        await upsertRecipe(
            input('marmiton:3', 'Gratin dauphinois', ['pomme de terre'], 3000)
        );

        // The needle is *longer* than the title: the old substring tier only
        // looked one way (`title.includes(needle)`), so a spoken sentence that
        // wrapped the title found nothing at all.
        expect(
            (
                await findRecipeByTitle(
                    'la recette du gratin dauphinois de ma grand mere'
                )
            )!.sourceKey
        ).toBe('marmiton:3');
        expect(
            (await findRecipeByTitle('le gratin dauphinois de ma mere'))!
                .sourceKey
        ).toBe('marmiton:3');
    });

    test('the words of a title, in any order, are that title', async () => {
        // Measured at Fuse distance 0.65 — beyond its useful band — so this is a
        // deterministic tier, not a fuzzy one.
        expect((await findRecipeByTitle('basquaise de poulet'))!.sourceKey).toBe(
            'marmiton:1'
        );
    });

    test('a transcription slip is found; a mis-heard word is only offered', async () => {
        await upsertRecipe(
            input('marmiton:3', 'Gratin dauphinois', ['pomme de terre'], 3000)
        );

        // A one-letter slip is found — and the plural fold often catches it
        // deterministically ("dauphinois" folds to "dauphinoi", so the needle
        // *contains* the title), which is the best outcome there is: no question.
        const slip = await matchRecipeByTitle('gratin dauphinoit');
        expect(slip!.record.sourceKey).toBe('marmiton:3');
        expect(isActable(slip!)).toBe(true);

        // A mis-heard word reaches Fuse (0.375): offered, never acted on.
        const heard = await matchRecipeByTitle('gratin dolfinois');
        expect(heard!.record.sourceKey).toBe('marmiton:3');
        expect(heard!.kind).toBe('fuzzy');
        expect(isActable(heard!)).toBe(false);

        // Another dish is not a candidate at all (measured: no hit at 0.6).
        expect(await matchRecipeByTitle('ratatouille')).toBeUndefined();
        expect(await matchRecipeByTitle('chocolat')).toBeUndefined();
    });

    test('the two bands, from the measurements', () => {
        const fuzzy = (distance: number) =>
            isActable({ record: {} as any, distance, kind: 'fuzzy' });

        // A slip of the transcriber: act. A mis-heard word: ask.
        expect(fuzzy(0.135)).toBe(true);
        expect(fuzzy(0.375)).toBe(false);

        // Every deterministic tier acts, whatever its distance (they all score 0).
        expect(
            isActable({ record: {} as any, distance: 0, kind: 'substring' })
        ).toBe(true);
    });

    test('a deterministic match is always actable', async () => {
        const exact = await matchRecipeByTitle('Poulet basquaise');
        expect(exact!.kind).toBe('exact');
        expect(isActable(exact!)).toBe(true);

        const partial = await matchRecipeByTitle('basquaise');
        expect(partial!.kind).toBe('substring');
        expect(isActable(partial!)).toBe(true);
    });

    test('deleting removes the record', async () => {
        const id = db.__state.recipes[0]._id;
        expect(await deleteRecipe(id)).toBe(true);
        expect(await getRecipe(id)).toBeUndefined();
        expect(await deleteRecipe(id)).toBe(false);
    });
});

/**
 * The household's own photo is the one field of a record a caller may **remove**,
 * and the store is where "remove" happens: `$set` cannot delete a field, and a
 * `null` left behind would be a photo no route can serve (`publicRecipe` reads it
 * as "there is one").
 */
describe('the household photo', () => {
    const photo = 'data:image/jpeg;base64,cGhvdG8=';

    test('a save replaces it, and a save that does not mention it keeps it', async () => {
        const record = await upsertRecipe({
            ...input('manual:1', 'Crêpes'),
            imageData: photo,
        });
        expect(record.imageData).toBe(photo);

        // The tab only sends the field when the photo was touched: editing the
        // title alone must not drop the picture.
        const edited = await upsertRecipe(input('manual:1', 'Crêpes fines'));
        expect(edited.imageData).toBe(photo);
        expect((await getRecipe(record._id))!.imageData).toBe(photo);
    });

    test('null removes it, and the field is gone from the document', async () => {
        const record = await upsertRecipe({
            ...input('manual:1', 'Crêpes'),
            imageData: photo,
        });

        const cleared = await upsertRecipe({
            ...input('manual:1', 'Crêpes'),
            imageData: null,
        });

        expect(cleared.imageData).toBeUndefined();
        expect('imageData' in cleared).toBe(false);
        expect('imageData' in (await getRecipe(record._id))!).toBe(false);
    });

    test('a record created without one has none, and clearing is idempotent', async () => {
        const record = await upsertRecipe(input('manual:1', 'Crêpes'));
        expect(record.imageData).toBeUndefined();

        await upsertRecipe({ ...input('manual:1', 'Crêpes'), imageData: null });
        expect('imageData' in (await getRecipe(record._id))!).toBe(false);
    });
});