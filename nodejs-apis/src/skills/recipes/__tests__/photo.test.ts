/**
 * The photo's REST contract: what a client sends, what it gets back, and what the
 * image route serves.
 *
 * A photo is the one thing a recipe payload must never carry — the library is
 * read whole (`?limit=50`) — so this pins both halves of that rule: the field
 * travels in the **envelope** (`{recipe, imageData}` → the skill's `image`
 * option), and no answer ever contains the bytes, only the route that serves
 * them.
 *
 * The skill's own functions are stubbed (`../index`), like `timers/api.test.ts`
 * stubs its service: `draft.test.ts` owns the validation, `store.test.ts` the
 * storage and `manual.test.ts` the composition. `swagger.ts` is stubbed too
 * because the real one loads the whole provider registry to read a path prefix.
 */

jest.mock('../../../core/db', () => ({ cs: {} }));

jest.mock('../../../swagger', () => ({ defaultApiPath: '/api/' }));

jest.mock('../index', () => ({
    RECIPE_ACTIONS: [{ id: 'add-to-shopping', label: 'Courses' }],
    createManualRecipe: jest.fn(),
    updateRecipe: jest.fn(),
    getRecipe: jest.fn(),
    importRecipe: jest.fn(),
    listRecipes: jest.fn(),
    removeRecipe: jest.fn(),
    runRecipeAction: jest.fn(),
    searchRecipes: jest.fn(),
}));

import { RecipeRecord } from '../../../types';
import routes, { publicRecipe } from '../api';
import { createManualRecipe, getRecipe, updateRecipe } from '../index';

const mockCreate = createManualRecipe as jest.Mock;
const mockUpdate = updateRecipe as jest.Mock;
const mockGet = getRecipe as jest.Mock;

const createRoute = (routes as any)['recipes'];
const editRoute = (routes as any)['recipes/:id'];
const imageRoute = (routes as any)['recipes/:id/image'];

/** The one photo every case shares: 5 bytes, mime and all. */
const PHOTO = 'data:image/jpeg;base64,cGhvdG8=';

const crepes = { title: 'Crêpes', ingredients: [{ name: 'farine' }] };

/** A stored record, as the store would hand it back. */
function record(overrides: Partial<RecipeRecord> = {}): RecipeRecord {
    return {
        _id: 'r1',
        sourceKey: 'marmiton:1',
        source: 'marmiton',
        recipe: {
            title: 'Crêpes',
            prepTimeS: 0,
            cookTimeS: 0,
            ingredients: [],
            steps: [],
        },
        summary: 'Recette « Crêpes ».',
        titleFold: 'crepe',
        imageUrl: 'https://assets.afcdn.com/poulet.jpg',
        createdAt: 1,
        updatedAt: 2,
        ...overrides,
    };
}

/** The `res` a `fullHandler` answers through, capturing what it wrote. */
function fakeRes() {
    const res: any = {
        headers: {} as { [key: string]: string },
        setHeader: (key: string, value: string) => {
            res.headers[key] = value;
        },
        status: (code: number) => {
            res.statusCode = code;
            return res;
        },
        json: (body: any) => {
            res.body = body;
            return res;
        },
        send: (payload: any) => {
            res.sent = payload;
            return res;
        },
    };
    return res;
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('a photo never travels in the Recipe', () => {
    test('creating sends it beside the recipe, as an option', async () => {
        mockCreate.mockResolvedValue(record({ imageData: PHOTO }));
        const res = fakeRes();

        await createRoute.post.fullHandler(
            {
                body: { recipe: crepes, imageData: PHOTO },
                user: { name: 'Quentin' },
            },
            res
        );

        // The envelope, not the domain object: `Recipe` has no image field.
        expect(mockCreate).toHaveBeenCalledWith(crepes, {
            user: 'Quentin',
            image: PHOTO,
        });
        expect(res.body.recipe.photoUrl).toBe('/api/recipes/r1/image');
        expect(JSON.stringify(res.body)).not.toContain('image/jpeg');
    });

    test('an edit says what happened to it (kept, removed, replaced)', async () => {
        mockUpdate.mockResolvedValue(record());
        const send = (body: any) =>
            editRoute.put.fullHandler(
                { params: { id: 'r1' }, body, user: null },
                fakeRes()
            );

        // Absent: the tab did not touch the photo, the store keeps it.
        await send({ recipe: crepes });
        expect(mockUpdate).toHaveBeenLastCalledWith('r1', crepes, {
            user: undefined,
            image: undefined,
        });

        // Explicitly removed: the record goes back to the page's picture.
        await send({ recipe: crepes, imageData: null });
        expect(mockUpdate).toHaveBeenLastCalledWith('r1', crepes, {
            user: undefined,
            image: null,
        });

        // Replaced.
        await send({ recipe: crepes, imageData: PHOTO });
        expect(mockUpdate).toHaveBeenLastCalledWith('r1', crepes, {
            user: undefined,
            image: PHOTO,
        });
    });

    test('publicRecipe answers a route, and the page picture when there is none', () => {
        const withPhoto = publicRecipe(record({ imageData: PHOTO }));
        // Two fields, two meanings: the page's picture stays `imageUrl`, the
        // household's is a route — never the bytes.
        expect(withPhoto.photoUrl).toBe('/api/recipes/r1/image');
        expect(withPhoto.imageUrl).toBe('https://assets.afcdn.com/poulet.jpg');
        expect('imageData' in withPhoto).toBe(false);
        expect(JSON.stringify(withPhoto)).not.toContain('base64');

        // No household photo: what an imported recipe has always shown, and
        // nothing for a client to fetch.
        const withoutPhoto = publicRecipe(record());
        expect(withoutPhoto.imageUrl).toBe(
            'https://assets.afcdn.com/poulet.jpg'
        );
        expect('photoUrl' in withoutPhoto).toBe(false);

        // And a recipe that has neither keeps saying so, rather than pointing
        // nowhere: `photoUrl ?? imageUrl` is simply absent.
        const neither = publicRecipe(record({ imageUrl: undefined }));
        expect(neither.imageUrl).toBeUndefined();
        expect(neither.photoUrl).toBeUndefined();
    });
});

describe('GET /api/recipes/:id/image', () => {
    test('serves the bytes with the mime they were stored as', async () => {
        mockGet.mockResolvedValue(record({ imageData: PHOTO }));
        const res = fakeRes();

        await imageRoute.get.fullHandler({ params: { id: 'r1' } }, res);

        expect(res.headers['Content-Type']).toBe('image/jpeg');
        expect(res.sent).toEqual(Buffer.from('photo'));
    });

    test('404 when the recipe has no photo of its own, or does not exist', async () => {
        mockGet.mockResolvedValue(record());
        const withoutPhoto = fakeRes();
        await imageRoute.get.fullHandler({ params: { id: 'r1' } }, withoutPhoto);
        expect(withoutPhoto.statusCode).toBe(404);

        mockGet.mockResolvedValue(undefined);
        const unknown = fakeRes();
        await imageRoute.get.fullHandler({ params: { id: 'nope' } }, unknown);
        expect(unknown.statusCode).toBe(404);
    });
});
