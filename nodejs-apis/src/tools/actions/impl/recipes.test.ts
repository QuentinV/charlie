import { setPending } from '../../../ai/pending';
import { tools } from './recipes';
import {
    addRecipeToShopping,
    isActable,
    importRecipe,
    matchRecipeByTitle,
    searchRecipes,
} from '../../../skills/recipes';

jest.mock('../../../ai/pending', () => ({
    setPending: jest.fn(),
}));

jest.mock('../../../skills/recipes', () => ({
    addRecipeToShopping: jest.fn(),
    isActable: jest.fn(),
    importRecipe: jest.fn(),
    matchRecipeByTitle: jest.fn(),
    searchRecipes: jest.fn(),
    // The action trims the spoken query; the real one does more (grammar
    // stripping), which `skills/recipes` already tests.
    spokenRecipeQuery: (text: string) => text.trim(),
}));

const byTitle = matchRecipeByTitle as jest.Mock;
const actable = isActable as jest.Mock;
const toShopping = addRecipeToShopping as jest.Mock;
const importOne = importRecipe as jest.Mock;
const search = searchRecipes as jest.Mock;
const pending = setPending as jest.Mock;

const RECORD = { _id: 'r1', recipe: { title: 'Muffins' } } as any;

/** What the matcher returns for a title it recognises. */
const MATCH = { record: RECORD, distance: 0, kind: 'exact' } as any;

const run = (name: keyof typeof tools, req: any) =>
    (tools[name].exec as any)(req);

beforeEach(() => {
    jest.clearAllMocks();
    actable.mockReturnValue(true);
});

describe('saveRecipe ("sauvegarde la")', () => {
    it('keeps the candidate the search just read out', async () => {
        search.mockResolvedValue([
            { url: 'https://m.test/muffins', title: 'Muffins' },
        ]);
        importOne.mockResolvedValue(RECORD);

        const reply = await run('saveRecipe', { slots: { text: 'muffins' } });

        // The same ranking, and the page is what gets saved — the recipe is
        // recomputed from the query, never remembered from the previous turn.
        expect(search).toHaveBeenCalledWith('muffins', { limit: 3 });
        expect(importOne).toHaveBeenCalledWith(
            { url: 'https://m.test/muffins' },
            undefined
        );
        expect(reply).toContain('Muffins');
    });

    it('says it found nothing rather than claim a save', async () => {
        search.mockResolvedValue([]);

        const reply = await run('saveRecipe', { slots: { text: 'zzz' } });

        expect(importOne).not.toHaveBeenCalled();
        expect(reply).toContain('zzz');
    });

    it('never reports a save the site refused', async () => {
        search.mockRejectedValue(new Error('offline'));

        const reply = await run('saveRecipe', { slots: { text: 'muffins' } });

        expect(reply).not.toContain('Muffins');
    });

    it('asks which recipe instead of acting on nothing', async () => {
        const reply = await run('saveRecipe', {
            slots: {},
            user: 'alice',
            sessionId: 's1',
        });

        // No query, no search, no import — the next utterance becomes the recipe.
        expect(search).not.toHaveBeenCalled();
        expect(importOne).not.toHaveBeenCalled();
        expect(pending).toHaveBeenCalledWith(
            { user: 'alice', sessionId: 's1' },
            { slot: 'text', intent: 'saveRecipe', reason: 'no recipe at hand' }
        );
        expect(reply).toContain('recette');
    });
});

describe('addRecipeIngredients ("ajoute les ingredients aux courses")', () => {
    it('asks which recipe when it has none in hand', async () => {
        const reply = await run('addRecipeIngredients', {
            slots: {},
            user: 'bob',
            sessionId: 's2',
        });

        // The old behaviour guessed: a leftover query ("courses") imported
        // whatever the site ranked first — a random recipe on the household list.
        expect(byTitle).not.toHaveBeenCalled();
        expect(importOne).not.toHaveBeenCalled();
        expect(toShopping).not.toHaveBeenCalled();
        expect(pending).toHaveBeenCalledWith(
            { user: 'bob', sessionId: 's2' },
            {
                slot: 'text',
                intent: 'addRecipeIngredients',
                reason: 'no recipe at hand',
            }
        );
        expect(reply).toContain('recette');
    });

    it('uses the library when the recipe is already there', async () => {
        byTitle.mockResolvedValue(MATCH);
        toShopping.mockResolvedValue({ ok: true });

        await run('addRecipeIngredients', { slots: { text: 'muffins' } });

        expect(importOne).not.toHaveBeenCalled();
        expect(toShopping).toHaveBeenCalledWith('r1', undefined);
    });

    it('fetches a recipe that was only searched, instead of refusing it', async () => {
        byTitle.mockResolvedValue(undefined);
        importOne.mockResolvedValue(RECORD);
        toShopping.mockResolvedValue({ ok: true });

        await run('addRecipeIngredients', { slots: { text: 'muffins' } });

        expect(importOne).toHaveBeenCalledWith(
            { query: 'muffins', index: 0 },
            undefined
        );
        expect(toShopping).toHaveBeenCalledWith('r1', undefined);
    });

    it('touches no list when the recipe cannot be fetched', async () => {
        byTitle.mockResolvedValue(undefined);
        importOne.mockRejectedValue(new Error('offline'));

        await run('addRecipeIngredients', { slots: { text: 'muffins' } });

        expect(toShopping).not.toHaveBeenCalled();
    });

    it('offers a near-miss instead of fetching another dish', async () => {
        byTitle.mockResolvedValue({
            record: RECORD,
            distance: 0.375,
            kind: 'fuzzy',
        });
        actable.mockReturnValue(false);

        const reply = await run('addRecipeIngredients', {
            slots: { text: 'muffins aux pepites' },
            user: 'bob',
            sessionId: 's2',
        });

        // The old fallback imported whatever the site ranked first: a *different*
        // dish's ingredients on the household list. Ask instead.
        expect(importOne).not.toHaveBeenCalled();
        expect(toShopping).not.toHaveBeenCalled();
        expect(pending).toHaveBeenCalledWith(
            { user: 'bob', sessionId: 's2' },
            expect.objectContaining({
                slot: 'text',
                intent: 'addRecipeIngredients',
                options: ['Muffins'],
            })
        );
        expect(reply).toContain('Muffins');
    });
});

describe('searchRecipe ("cherche une recette de…")', () => {
    const CANDIDATE = { url: 'https://m.test/muffins', title: 'Muffins' };

    it('reads the household library before the site', async () => {
        byTitle.mockResolvedValue(MATCH);
        search.mockResolvedValue([CANDIDATE]);

        const reply = await run('searchRecipe', { slots: { text: 'muffins' } });

        expect(reply).toContain('bibliothèque');
        expect(reply).toContain('Muffins');
    });

    it('answers from the library when the site has nothing', async () => {
        byTitle.mockResolvedValue(MATCH);
        search.mockResolvedValue([]);

        const reply = await run('searchRecipe', { slots: { text: 'muffins' } });

        expect(reply).toContain('bibliothèque');
        expect(reply).not.toContain('aucune');
    });

    it('answers from the library when the site is unreachable', async () => {
        byTitle.mockResolvedValue(MATCH);
        search.mockRejectedValue(new Error('offline'));

        const reply = await run('searchRecipe', { slots: { text: 'muffins' } });

        expect(reply).toContain('bibliothèque');
    });

    it('never mentions the library when it has no match', async () => {
        byTitle.mockResolvedValue(undefined);
        search.mockResolvedValue([CANDIDATE]);

        const reply = await run('searchRecipe', { slots: { text: 'muffins' } });

        expect(reply).not.toContain('bibliothèque');
    });
});
