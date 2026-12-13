/**
 * Persistence of the household's cooking library (collection `recipes`).
 *
 * Deliberately dumb, like `skills/shopping/list.ts`: the skill's `index.ts`
 * decides what a record means, this only reads and writes it.
 *
 * `sourceKey` is the identity: importing the same page twice **updates** the
 * record in place (`marmiton:16969`), so a library never grows duplicates. The
 * folded title/ingredients are written here, at save time, so a search is a
 * string match instead of a scan of every recipe.
 */
import Fuse from 'fuse.js';
import { v4 as uuid } from 'uuid';
import { cs } from '../../core/db';
import { RecipeRecord, RecipeSource } from '../../types';
import { foldName } from '../shopping/items.logic';

const MAX_PAGE = 200;

/** Identity of a stored recipe, by source (`marmiton:16969`, `scan:<id>`). */
export function recipeSourceKey(source: RecipeSource, id: string): string {
    return `${source}:${id}`;
}

/** What a caller provides; the store owns the id, the folds and the stamps. */
export type RecipeRecordInput = Omit<
    RecipeRecord,
    '_id' | 'titleFold' | 'ingredientsFold' | 'createdAt' | 'updatedAt' | 'imageData'
> & {
    createdAt?: number;
    /**
     * The household's photo: `undefined` keeps the stored one, `null` removes it
     * (`$unset` — a `$set` cannot delete a field), a data URL replaces it.
     */
    imageData?: string | null;
};

function folds(record: RecipeRecord): Pick<
    RecipeRecord,
    'titleFold' | 'ingredientsFold'
> {
    return {
        titleFold: foldName(record.recipe.title),
        ingredientsFold: foldName(
            (record.recipe.ingredients ?? []).map((i) => i.name).join(' ')
        ),
    };
}

/** Create or refresh the record of one source. Returns the stored document. */
export async function upsertRecipe(
    input: RecipeRecordInput
): Promise<RecipeRecord> {
    const existing = await cs.recipes.findOne({ sourceKey: input.sourceKey });
    const now = Date.now();

    // The photo is the one field a caller may **remove**, so it never travels in
    // the same bag as the rest: `$set` cannot delete a field, and a `null` left
    // in the document is a photo no route can serve.
    const { imageData, ...rest } = input;
    // `null` (or an empty string) is "no photo of my own"; `undefined` is "I did
    // not touch it", which keeps whatever is stored.
    const removed = imageData === null || imageData === '';
    const photo = removed ? null : (imageData ?? existing?.imageData);

    const record: RecipeRecord = {
        ...rest,
        _id: existing?._id ?? uuid(),
        ...folds(input as RecipeRecord),
        createdAt: existing?.createdAt ?? input.createdAt ?? now,
        updatedAt: now,
        ...(photo ? { imageData: photo } : {}),
    };

    // Never `$set` `_id`: Mongo refuses to modify it.
    const { _id, ...fields } = record;
    await cs.recipes.updateOne(
        { _id },
        {
            $set: fields,
            ...(removed ? { $unset: { imageData: '' } } : {}),
        },
        { upsert: true }
    );
    return record;
}

export async function getRecipe(id: string): Promise<RecipeRecord | undefined> {
    return (await cs.recipes.findOne({ _id: id })) ?? undefined;
}

export async function findBySourceKey(
    sourceKey: string
): Promise<RecipeRecord | undefined> {
    return (await cs.recipes.findOne({ sourceKey })) ?? undefined;
}

/**
 * The library, newest first, optionally filtered on a folded needle or on the
 * scan it was read from.
 *
 * The filter is applied in memory over the last `MAX_PAGE` recipes: a household
 * library is small, and `foldName` is what makes "crêpes" find "Crepes" — the
 * same folding the shopping list uses, never a Mongo regex.
 */
export async function listRecipes(
    query: { query?: string; limit?: number; scanId?: string } = {}
): Promise<RecipeRecord[]> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), MAX_PAGE);
    const needle = foldName(query.query);

    // `scanId` is the Scan tab asking "did I already file this document?".
    const filter: { [key: string]: string } = {};
    if (query.scanId) filter.scanId = query.scanId;

    const docs: RecipeRecord[] = await cs.recipes
        .find(filter)
        .sort({ createdAt: -1 })
        .limit(needle ? MAX_PAGE : limit)
        .toArray();

    if (!needle) return docs;

    return docs
        .filter(
            (doc) =>
                (doc.titleFold ?? '').includes(needle) ||
                (doc.ingredientsFold ?? '').includes(needle)
        )
        .slice(0, limit);
}

/**
 * The library record a scan produced, if the household kept it.
 *
 * This is what tells the Scan tab "already in my recipes" and gives it a link,
 * without the scan record mirroring the library: the collection stays the only
 * source of truth, so deleting a recipe makes the link disappear.
 */
export async function findRecipeByScanId(
    scanId: string
): Promise<RecipeRecord | undefined> {
    if (!scanId) return undefined;
    return (await cs.recipes.findOne({ scanId })) ?? undefined;
}

/** The stored recipes among these source keys (the search marks them). */
export async function savedSourceKeys(keys: string[]): Promise<string[]> {
    if (!keys?.length) return [];
    const docs = await cs.recipes
        .find({ sourceKey: { $in: keys } }, { projection: { sourceKey: 1 } })
        .toArray();
    return docs.map((d: RecipeRecord) => d.sourceKey);
}

/**
 * Fuse's own unit: a **distance**, 0 being the title itself. The two bands are
 * measured, not guessed, over a real library (`poulet basquaise`, `pate a
 * crepes`, `gratin dauphinois`, `poulet basquaise au cookeo`, `tarte aux
 * pommes`):
 *
 *     "gratin dauphinoit"   0.135   a transcription slip   → act
 *     "gratin dolfinois"    0.375   a mis-heard word       → offer
 *     "cookeo"              0.447   a distinctive word     → offer
 *     "ratatouille"         none    another dish           → nothing
 *     "chocolat"            0.720   (at threshold 0.7)     → nothing
 *
 * Acting needs the match this close — a slip of the transcriber, not a dish.
 */
const ACT_DISTANCE = 0.2;

/**
 * The loosest distance worth *offering* a candidate for: the very threshold
 * `tools/actions/impl/devices.ts` proposes device names with, because it is the
 * same gesture (rank the closest of a bad lot, let the user refuse).
 *
 * It is also where the debris stops: at 0.7 "ratatouille" scores 0.73 and
 * "chocolat" 0.72. No threshold both widens the useful band and keeps the junk
 * out — which is why the two *long* needles a voice produces are answered by the
 * deterministic tiers below, and never by a looser Fuse.
 */
export const PROPOSE_DISTANCE = 0.6;

/** How a spoken name was matched, best tier first. */
export type RecipeMatchKind =
    | 'exact'
    | 'prefix'
    | 'substring'
    | 'tokens'
    | 'fuzzy';

export interface RecipeMatch {
    record: RecipeRecord;
    /** Fuse's unit (0 = the title itself); every deterministic tier scores 0. */
    distance: number;
    kind: RecipeMatchKind;
}

/** The words of a folded title, as a set — order carries no meaning in a name. */
function wordSet(folded: string): Set<string> {
    return new Set(folded.split(/\s+/).filter(Boolean));
}

/** Is every word of `title` spoken in `needle`? ("basquaise de poulet" → yes.) */
function spokenWordsCover(needleWords: Set<string>, title: string): boolean {
    const titleWords = [...wordSet(title)];
    return (
        titleWords.length > 0 && titleWords.every((w) => needleWords.has(w))
    );
}

/**
 * The best match of a spoken recipe name, best tier first.
 *
 * The deterministic tiers come **first**, and they are what answers the two long
 * needles a voice produces: a title the sentence *contains* ("la recette du
 * gratin dauphinois de ma grand-mère", which the old one-way substring tier could
 * not see) and a title whose words are all spoken in another order ("basquaise de
 * poulet"). Measured, both sit beyond Fuse's useful band (0.80 and 0.65) — and
 * widening the band is not an option (see the constants above) — so neither is
 * left to a distance. The shortest title wins inside a tier, so "poulet
 * basquaise" still prefers the recipe actually called that over "Poulet basquaise
 * au Cookeo".
 *
 * Only a needle no tier explains reaches Fuse: a **transcription slip**, which is
 * what a voice interface produces all day.
 *
 * The caller decides what a weak match is worth: `kind` and `distance` say how it
 * was found, so an action can act on a deterministic tier and *offer* a fuzzy one
 * instead of acting on the wrong dish (`isActable`).
 */
export async function matchRecipeByTitle(
    title: string
): Promise<RecipeMatch | undefined> {
    const needle = foldName(title);
    if (!needle) return undefined;

    const docs: RecipeRecord[] = await cs.recipes
        .find({})
        .sort({ createdAt: -1 })
        .limit(MAX_PAGE)
        .toArray();

    const byTitle = (doc: RecipeRecord) => doc.titleFold ?? '';
    const shortest = (pool: RecipeRecord[]) =>
        pool.sort((a, b) => byTitle(a).length - byTitle(b).length)[0];

    const exact = docs.find((doc) => byTitle(doc) === needle);
    if (exact) return { record: exact, distance: 0, kind: 'exact' };

    const prefixed = docs.filter((doc) => byTitle(doc).startsWith(needle));
    if (prefixed.length) {
        return { record: shortest(prefixed), distance: 0, kind: 'prefix' };
    }

    // Both directions: "gratin" is inside "gratin dauphinois", and the spoken
    // sentence "…du gratin dauphinois de ma grand-mère" *contains* the title.
    const contained = docs.filter(
        (doc) =>
            byTitle(doc).includes(needle) || needle.includes(byTitle(doc))
    );
    if (contained.length) {
        return { record: shortest(contained), distance: 0, kind: 'substring' };
    }

    // The same words in another order ("basquaise de poulet").
    const needleWords = wordSet(needle);
    const reordered = docs.filter((doc) =>
        spokenWordsCover(needleWords, byTitle(doc))
    );
    if (reordered.length) {
        return { record: shortest(reordered), distance: 0, kind: 'tokens' };
    }

    const fuse = new Fuse(docs, {
        keys: ['titleFold'],
        threshold: PROPOSE_DISTANCE,
        includeScore: true,
    });
    const best = fuse.search(needle)[0];
    if (!best) return undefined;
    return { record: best.item, distance: best.score ?? 1, kind: 'fuzzy' };
}

/**
 * Is this match close enough to **act** on without asking?
 *
 * Everything deterministic is (the user said the dish). A fuzzy one only when it
 * is a slip of the transcriber — because acting on the wrong dish opens a session,
 * publishes a step and starts timers.
 */
export function isActable(match: RecipeMatch): boolean {
    return match.kind !== 'fuzzy' || match.distance <= ACT_DISTANCE;
}

/** The stored recipe a spoken name means, whatever tier answered. */
export async function findRecipeByTitle(
    title: string
): Promise<RecipeRecord | undefined> {
    return (await matchRecipeByTitle(title))?.record;
}

export async function deleteRecipe(id: string): Promise<boolean> {
    const result = await cs.recipes.deleteOne({ _id: id });
    return (result?.deletedCount ?? 0) > 0;
}