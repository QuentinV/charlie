/**
 * Tier-1 recipe actions (no LLM): look a recipe up, and put a saved recipe's
 * ingredients on the shopping list.
 *
 * A voice search **never saves**: it announces the best-rated candidates and the
 * household decides (Recettes tab, or by asking the agent to save one). Saving
 * silently would turn "qu'est-ce que je pourrais cuisiner ?" into a library
 * nobody curates.
 */
import { setPending } from '../../../ai/pending';
import { Tools } from '../../../types';
import {
    addRecipeToShopping,
    isActable,
    importRecipe,
    matchRecipeByTitle,
    searchRecipes,
    spokenRecipeQuery,
} from '../../../skills/recipes';
import { t } from '../langs';

interface RecipeRequest {
    freeText?: string;
    slots?: { text?: string };
    user?: string;
    sessionId?: string;
}

/** "cherche une recette de poulet basquaise" → "poulet basquaise". */
function queryOf(req: RecipeRequest): string {
    return spokenRecipeQuery(req?.slots?.text ?? req?.freeText ?? '');
}

/**
 * No recipe at hand: **ask, never guess**.
 *
 * The alternative was worse and silent — acting on a leftover query ("courses",
 * "deuxieme recette") imports whatever the site happens to rank first, i.e. a
 * random recipe's ingredients on the household list. The next utterance becomes
 * the recipe name (`pending.answer` re-runs this intent with the slot filled),
 * and the question goes stale after a minute like any other.
 */
function askWhichRecipe(req: RecipeRequest, intent: string): string {
    setPending(
        { user: req?.user, sessionId: req?.sessionId },
        { slot: 'text', intent, reason: 'no recipe at hand' }
    );
    return t('recipes.which');
}

/** Number of candidates the voice reads (short and comparable). */
const SPOKEN_CANDIDATES = 3;

/**
 * The recipe the household already has, when the spoken name means one.
 *
 * Read **before** the site: a saved recipe is the one they can see on screen, and
 * Marmiton may rank it far down (or not at all). A weak match is not one — asking
 * is the caller's job, not this helper's.
 */
async function libraryRecipe(query: string) {
    const match = await matchRecipeByTitle(query);
    return match && isActable(match) ? match.record : undefined;
}

/**
 * Offer a near-miss instead of acting on it — the device-name gesture, reused:
 * the next utterance answers "Tu veux dire « X » ?" and the exact tier then hits.
 */
function offerRecipe(
    req: RecipeRequest,
    intent: string,
    title: string
): string {
    setPending(
        { user: req?.user, sessionId: req?.sessionId },
        {
            slot: 'text',
            intent,
            options: [title],
            reason: 'a close recipe',
        }
    );
    return t('candidate.confirm', { name: title });
}

export const tools: Tools = {
    searchRecipe: {
        exec: async (req: RecipeRequest) => {
            const query = queryOf(req);
            if (!query) return false;

            const stored = await libraryRecipe(query);

            try {
                const candidates = await searchRecipes(query, {
                    limit: SPOKEN_CANDIDATES,
                });
                if (!candidates.length) {
                    return stored
                        ? t('recipes.libraryOnly', {
                              title: stored.recipe.title,
                          })
                        : t('recipes.none', { query });
                }

                const best = candidates[0];
                return (
                    (stored
                        ? t('recipes.inLibrary', {
                              title: stored.recipe.title,
                          }) + ' '
                        : '') +
                    t('recipes.found', {
                        count: candidates.length,
                        title: best.title,
                        rating: best.rating
                            ? t('recipes.rating', {
                                  value: String(best.rating.value).replace(
                                      '.',
                                      ','
                                  ),
                                  count: best.rating.count,
                              })
                            : '',
                    })
                );
            } catch {
                // The site being unreachable is not a failed command: say it —
                // unless the library already had the answer.
                if (stored) {
                    return t('recipes.libraryOnly', {
                        title: stored.recipe.title,
                    });
                }
                return t('recipes.unreachable');
            }
        },
    },
    /**
     * "sauvegarde la", "ajoute la" — keep the recipe the conversation is about.
     *
     * The candidate is **recomputed, never remembered**: the voice read out
     * candidate #0 of the rating ranking, and this asks the same question and gets
     * the same answer. Nothing has to survive the turn (the pipeline writes the
     * focus *after* an action ran, so a cache set here would be overwritten).
     */
    saveRecipe: {
        exec: async (req: RecipeRequest) => {
            const query = queryOf(req);
            if (!query) return askWhichRecipe(req, 'saveRecipe');

            try {
                const [best] = await searchRecipes(query, {
                    limit: SPOKEN_CANDIDATES,
                });
                if (!best) return t('recipes.none', { query });

                const record = await importRecipe({ url: best.url }, req?.user);
                return t('recipes.saved', { title: record.recipe.title });
            } catch {
                // The site being unreachable is not a failed command: say it.
                return t('recipes.unreachable');
            }
        },
    },
    /**
     * "ajoute les ingrédients aux courses" — the library first, then the site.
     *
     * A recipe that was only *searched* is not in the library, so it is fetched
     * (same ranking, candidate #0) rather than refused to a user who can see it on
     * screen. **Acting** on a recipe is what saves it; the search itself never does.
     */
    addRecipeIngredients: {
        exec: async (req: RecipeRequest) => {
            const query = queryOf(req);
            if (!query) return askWhichRecipe(req, 'addRecipeIngredients');

            const match = await matchRecipeByTitle(query);

            // A near-miss must never silently fetch **another** recipe: the old
            // fallback imported whatever the site ranked first, i.e. a different
            // dish's ingredients onto the household list.
            if (match && !isActable(match)) {
                return offerRecipe(
                    req,
                    'addRecipeIngredients',
                    match.record.recipe.title
                );
            }

            let record = match?.record;
            if (!record) {
                // The ingredients of a recipe that was only *searched*: fetch it
                // (same ranking, candidate #0) rather than refuse a recipe the user
                // can see on screen. **Acting** on a recipe is what saves it; the
                // search itself still never saves anything.
                try {
                    record = await importRecipe({ query, index: 0 }, req?.user);
                } catch {
                    return t('recipes.unknown', { query });
                }
            }

            const result = await addRecipeToShopping(record._id, req?.user);
            return result.ok ? t('recipes.added') : t('recipes.failed');
        },
    },
};

export default tools;