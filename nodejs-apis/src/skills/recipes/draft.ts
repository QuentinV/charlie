/**
 * A recipe written by the household, made safe to store.
 *
 * The two other entry points of the skill argue with a **source**: the vision
 * module and the Marmiton adapter bound what a model or a page may inject
 * (`UNIT_ENUM` as a closed enum, a unit backed by evidence, no amount without a
 * positive quantity). A hand-written recipe has no source to betray — the
 * household *is* the source — so nothing here guesses at what was meant and
 * nothing is dropped in the spirit of "the page did not say it".
 *
 * What is enforced is the shape `Recipe` declares (`types.ts`): numbers where
 * numbers are expected, `unit` only ever behind a quantity, a title and at least
 * one ingredient. Anything else the client sends is either kept as typed or
 * capped, never silently reinterpreted.
 *
 * Pure: no I/O, no clock, no model. Throwing is the caller's mistake (the route
 * answers 400), never a half recipe.
 */
import { parseDataUrl, toDataUrl } from '../../ai/image';
import { Recipe, RecipeEstimatedFor, RecipeIngredient } from '../../types';
import { estimatedForOf, recipeUnitLabel } from './recipe';

/** A paste or a runaway client cannot grow a document without bound. */
export const MAX_INGREDIENTS = 100;
export const MAX_STEPS = 60;
/** A recipe slower than a day is a typo, not a dish. */
export const MAX_RECIPE_TIME_S = 24 * 60 * 60;

const MAX_TITLE = 200;
const MAX_NAME = 200;
const MAX_UNIT = 40;
const MAX_NOTE = 200;
const MAX_STEP = 2000;
const MAX_PEOPLE = 1000;
const MAX_QUANTITY = 100000;

/**
 * The household's own photo of a recipe, and the format it may be in.
 *
 * The tab resizes in the browser (≈40–60 kB) and posts a `data:` URL. The cap is
 * generous enough for a client that resizes badly and small enough that a
 * document stays a document: the library is read whole
 * (`GET /api/recipes?limit=50`), so a photo must never become the payload's size.
 */
export const MAX_RECIPE_IMAGE_BYTES = 300 * 1024;

/**
 * Only raster formats, and only the three every browser draws.
 *
 * `ai/image.ts#parseDataUrl` decodes any `data:` URL; the closed set lives here,
 * because an SVG is not a photo — it is the one image format a browser executes,
 * and this mime is served back as the `Content-Type` of `…/:id/image`.
 */
const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * What a client may send: the `Recipe` shape, every field optional — the tab
 * posts what its form holds, a script may post the bare draft.
 */
export interface RecipeDraft {
    title?: string;
    estimatedFor?: { persons?: number; quantity?: number; name?: string };
    /** Seconds. */
    prepTimeS?: number;
    cookTimeS?: number;
    ingredients?: Array<{
        name?: string;
        quantity?: number;
        unit?: string;
        note?: string;
    }>;
    steps?: string[];
}

/** Trimmed non-empty string, capped. */
function text(value: unknown, max: number): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim().slice(0, max).trim();
    return trimmed ? trimmed : undefined;
}

/** A number sent as a number, or as text a human typed ("1,5" included). */
function numeric(value: unknown): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.trim()) {
        return Number(value.trim().replace(',', '.'));
    }
    return 0;
}

/**
 * A positive amount, two decimals, clamped; `0` when there is none.
 *
 * `0` is the skill's "the source does not say" marker for a quantity, so an
 * absent or unreadable field is that — never `NaN`, never a negative amount.
 */
function amount(value: unknown, max: number): number {
    const n = numeric(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(Math.round(n * 100) / 100, max);
}

/** People are whole: "6 personnes", never 6,5. */
function people(value: unknown): number {
    return Math.trunc(amount(value, MAX_PEOPLE));
}

/** Seconds of prep/cooking, clamped to a day, `0` when not given. */
function seconds(value: unknown): number {
    return Math.trunc(amount(value, MAX_RECIPE_TIME_S));
}

/**
 * One ingredient line, or `undefined` when it has no name.
 *
 * The unit keeps the household's own words: `recipeUnitLabel` canonicalizes what
 * the vocabulary knows ("grammes" → "g", "cuillères à soupe" → "c. à soupe") and
 * an unknown unit ("zeste") is kept verbatim — it describes this dish, it is not
 * something the shopping list has to understand.
 */
function ingredientOf(row: any): RecipeIngredient | undefined {
    const name = text(row?.name, MAX_NAME);
    if (!name) return undefined;

    const quantity = amount(row?.quantity, MAX_QUANTITY);
    // `Recipe.unit` only ever exists behind a quantity: a typed "g" on a line
    // without an amount is a mistake, not a precision.
    const unit = quantity
        ? (recipeUnitLabel(row?.unit) ?? text(row?.unit, MAX_UNIT))
        : undefined;
    const note = text(row?.note, MAX_NOTE);

    return {
        name,
        ...(quantity ? { quantity } : {}),
        ...(unit ? { unit } : {}),
        ...(note ? { note } : {}),
    };
}

/**
 * The draft itself, or the `{ recipe: {...} }` envelope — the tab posts the
 * record it holds, which carries the payload one level down.
 */
function envelopeOf(draft: unknown): Record<string, any> {
    const data =
        draft && typeof draft === 'object' && !Array.isArray(draft)
            ? (draft as Record<string, any>)
            : {};
    const inner = data.recipe;
    return inner && typeof inner === 'object' && !Array.isArray(inner)
        ? (inner as Record<string, any>)
        : data;
}

/**
 * Validate a written recipe and return the `Recipe` a record stores.
 *
 * Throws when the household forgot the two things a recipe cannot be without —
 * a title and an ingredient — because that is what the form is for.
 */
export function normalizeRecipeDraft(draft: unknown): Recipe {
    const data = envelopeOf(draft);

    const title = text(data.title, MAX_TITLE);
    if (!title) throw new Error('a recipe needs a title');

    const ingredients = (Array.isArray(data.ingredients) ? data.ingredients : [])
        .slice(0, MAX_INGREDIENTS)
        .map(ingredientOf)
        .filter((line): line is RecipeIngredient => !!line);
    if (!ingredients.length) {
        throw new Error('a recipe needs at least one ingredient');
    }

    const steps = (Array.isArray(data.steps) ? data.steps : [])
        .slice(0, MAX_STEPS)
        .map((step) => text(step, MAX_STEP))
        .filter((step): step is string => !!step);

    const estimate = data.estimatedFor ?? {};
    const yieldOf: RecipeEstimatedFor | undefined = estimatedForOf(
        people(estimate.persons),
        people(estimate.quantity),
        text(estimate.name, MAX_NAME)
    );

    return {
        title,
        ...(yieldOf ? { estimatedFor: yieldOf } : {}),
        prepTimeS: seconds(data.prepTimeS),
        cookTimeS: seconds(data.cookTimeS),
        ingredients,
        steps,
    };
}

/**
 * The household's photo of a recipe, or the instruction to change it.
 *
 * Three states, and the difference is what makes an edit safe:
 *
 *   * `undefined` — the field was not sent: **keep** whatever is stored (the tab
 *     only sends it when the photo was touched, so editing a title never carries
 *     a picture with it);
 *   * `null` (or an empty string) — **remove** it: the record goes back to having
 *     no photo of its own, and an imported one shows its page's picture again
 *     (`imageUrl`, which an edit never destroys);
 *   * a `data:` URL — **replace** it.
 *
 * What comes back is the canonical data URL of the bytes, not the string a
 * client typed, and the format and the size are enforced here rather than in the
 * route: this is the only way a photo enters a document.
 */
export function normalizeRecipeImage(
    value: unknown
): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    if (typeof value !== 'string') {
        throw new Error('the recipe photo must be a data URL');
    }

    const parsed = parseDataUrl(value.trim());
    if (!parsed || !IMAGE_MIMES.includes(parsed.mime)) {
        throw new Error(
            'the recipe photo must be a JPEG, PNG or WebP data URL'
        );
    }
    if (parsed.bytes.length > MAX_RECIPE_IMAGE_BYTES) {
        throw new Error(
            `the recipe photo is too big (${Math.round(
                parsed.bytes.length / 1024
            )} kB, ${MAX_RECIPE_IMAGE_BYTES / 1024} kB max)`
        );
    }

    return toDataUrl(parsed.mime, parsed.bytes);
}