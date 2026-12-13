/**
 * REST surface of the cooking skill.
 *
 * The Recettes tab is the only client, but nothing here is UI-shaped: the same
 * routes serve a script or Node-RED, and they all go through the skill's public
 * functions (`skills/recipes/index.ts`).
 *
 * Like every household document these routes stay behind the auth gate.
 */
import { parseDataUrl } from '../../ai/image';
import { defaultApiPath } from '../../swagger';
import { RecipeRecord, RestApis } from '../../types';
import {
    RECIPE_ACTIONS,
    createManualRecipe,
    getRecipe,
    importRecipe,
    listRecipes,
    removeRecipe,
    runRecipeAction,
    searchRecipes,
    updateRecipe,
} from './index';
import { RecipeSort } from './parse';

/**
 * Public shape of a recipe: `id` instead of `_id`, plus its follow-ups.
 *
 * The household's own photo is **stripped** here and answered as a route:
 * `GET /api/recipes?limit=50` is read whole whenever the tab opens, and fifty
 * base64 pictures would be megabytes per open. So a client gets two fields, each
 * with one meaning — `imageUrl` stays the **page's** picture (a URL any `<img>`
 * can take) and `photoUrl` is the household's, present only when there is one,
 * which is exactly the order a UI shows them in: `photoUrl ?? imageUrl`.
 */
export function publicRecipe(record: RecipeRecord) {
    const { _id, imageData, ...rest } = record;
    return {
        id: _id,
        ...rest,
        ...(imageData
            ? { photoUrl: `${defaultApiPath}recipes/${_id}/image` }
            : {}),
        actions: RECIPE_ACTIONS.map((action) => action.id),
    };
}

function sortOf(value: unknown): RecipeSort {
    return value === 'relevance' ? 'relevance' : 'rating';
}

/** Who wrote or edited the recipe: the authenticated user, or the body's hint. */
function userNameOf(user: unknown, body: any): string | undefined {
    return (
        (user as any)?.name ??
        (typeof body?.user === 'string' ? body.user : undefined)
    );
}

const routes: RestApis = {
    recipes: {
        get: {
            handler: async ({ query }) => ({
                recipes: (
                    await listRecipes({
                        query:
                            typeof query?.query === 'string'
                                ? query.query
                                : undefined,
                        // `scanId` is the Scan tab asking "did I already file this
                        // document in my recipes?" — the answer is the link it shows.
                        scanId:
                            typeof query?.scanId === 'string'
                                ? query.scanId
                                : undefined,
                        limit: Number(query?.limit) || 20,
                    })
                ).map(publicRecipe),
            }),
            description:
                'Saved recipes, newest first (filtered by text or by the scan they came from)',
            querySchema: {
                query: { type: 'string', required: false },
                scanId: { type: 'string', required: false },
                limit: { type: 'number', required: false },
            },
        },
        post: {
            fullHandler: async ({ body, user }, res: any) => {
                try {
                    const record = await createManualRecipe(
                        body?.recipe ?? body,
                        {
                            user: userNameOf(user, body),
                            // The photo rides in the envelope, beside `recipe`:
                            // `imageData` absent keeps nothing (a new record has
                            // no photo yet), `null` writes none, a data URL sets
                            // it. Never inside the `Recipe` shape.
                            image: body?.imageData,
                        }
                    );
                    res.json({ recipe: publicRecipe(record) });
                } catch (e) {
                    // A draft the household half filled in is a 400 with the
                    // reason (a title, an ingredient): nothing is stored.
                    res.status(400).json({
                        message:
                            (e as any)?.message ?? 'the recipe is not valid',
                    });
                }
            },
            description:
                'Write a recipe into the library: {recipe: {title, estimatedFor, prepTimeS, cookTimeS, ingredients, steps}, imageData?}',
        },
    },
    'recipes/search': {
        get: {
            handler: async ({ query }) => {
                const term =
                    typeof query?.q === 'string' ? query.q.trim() : '';
                if (!term) return { candidates: [] };

                try {
                    return {
                        candidates: await searchRecipes(term, {
                            limit: Number(query?.limit) || undefined,
                            sort: sortOf(query?.sort),
                        }),
                    };
                } catch (e) {
                    // The site being unreachable is not a client error: the tab
                    // shows the message and keeps the library usable.
                    return {
                        candidates: [],
                        error:
                            (e as any)?.message ??
                            'the recipe search failed',
                    };
                }
            },
            description:
                'Search Marmiton recipes (not saved): best-rated first by default',
            querySchema: {
                q: { type: 'string', required: true },
                limit: { type: 'number', required: false },
                sort: { type: 'string', required: false },
            },
        },
    },
    'recipes/import': {
        post: {
            fullHandler: async ({ body, user }, res: any) => {
                try {
                    const record = await importRecipe(
                        {
                            url:
                                typeof body?.url === 'string'
                                    ? body.url
                                    : undefined,
                            query:
                                typeof body?.query === 'string'
                                    ? body.query
                                    : undefined,
                            index: Number.isFinite(Number(body?.index))
                                ? Number(body.index)
                                : undefined,
                            sort: sortOf(body?.sort),
                        },
                        (user as any)?.name ??
                            (typeof body?.user === 'string'
                                ? body.user
                                : undefined)
                    );
                    res.json({ recipe: publicRecipe(record) });
                } catch (e) {
                    // A page that cannot be read is a 422 with the reason: the
                    // tab shows it instead of saving half a recipe.
                    res.status(422).json({
                        message:
                            (e as any)?.message ?? 'the recipe could not be read',
                    });
                }
            },
            description:
                'Import a Marmiton recipe into the library: {url} or {query, index}',
        },
    },
    'recipes/:id': {
        get: {
            handler: async ({ params }) => {
                const record = await getRecipe(params.id);
                return record
                    ? { recipe: publicRecipe(record) }
                    : { error: 'not found' };
            },
            description: 'One saved recipe, with its ingredients and steps',
        },
        put: {
            fullHandler: async ({ params, body, user }, res: any) => {
                try {
                    const record = await updateRecipe(
                        params.id,
                        body?.recipe ?? body,
                        {
                            user: userNameOf(user, body),
                            // Absent = the tab did not touch the photo (keep the
                            // stored one), `null` = it was removed, a data URL =
                            // it was replaced.
                            image: body?.imageData,
                        }
                    );
                    if (!record) {
                        // An id nothing stored is the one distinction a client
                        // acts on: 404 (gone) versus 400 (my draft is wrong).
                        res.status(404).json({ message: 'recipe not found' });
                        return;
                    }
                    res.json({ recipe: publicRecipe(record) });
                } catch (e) {
                    res.status(400).json({
                        message:
                            (e as any)?.message ?? 'the recipe is not valid',
                    });
                }
            },
            description:
                'Replace the payload of a saved recipe (provenance, rating and createdAt are kept; `imageData` absent keeps the household photo, null removes it)',
        },
        delete: {
            handler: async ({ params }) => ({
                removed: await removeRecipe(params.id),
            }),
            description: 'Remove a recipe from the library',
        },
    },
    'recipes/:id/image': {
        get: {
            fullHandler: async ({ params }, res: any) => {
                const record = await getRecipe(params.id);
                const photo = record?.imageData
                    ? parseDataUrl(record.imageData)
                    : undefined;
                if (!photo) {
                    res.status(404).json({ message: 'image not found' });
                    return;
                }
                res.setHeader('Content-Type', photo.mime);
                res.send(photo.bytes);
            },
            description:
                'The household’s own photo of a recipe (404 when it has none)',
        },
    },
    'recipes/:id/actions/:action': {
        post: {
            handler: async ({ params, body, user }) =>
                runRecipeAction(params.id, params.action, {
                    user:
                        (user as any)?.name ??
                        (typeof body?.user === 'string'
                            ? body.user
                            : undefined),
                }),
            description:
                'Run one of the recipe’s actions (add-to-shopping puts its ingredients on the list)',
        },
    },
};

export default routes;