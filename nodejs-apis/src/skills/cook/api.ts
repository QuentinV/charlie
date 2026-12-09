/**
 * REST surface of the cooking skill.
 *
 * The Echo's native pages and the voice path drive the same session module, but
 * the web app, a script or a test must be able to look at a session and move it
 * without a device in the loop. Every route goes through the one module the
 * device hits, so there is one definition of "open", "step" and "finish".
 *
 * Sessions are in memory, keyed by the device MAC (`echo/cook/session.ts`). The
 * `:id` of a route is the device's dashed MAC (`aa-bb-cc-dd-ee-ff`); the session
 * module normalises it to the canonical colon form, so it matches the key voice
 * turns open.
 */
import { HttpError } from '../../errors';
import { RecipeIngredient, RestApis } from '../../types';
import {
    addNote,
    addTimerNote,
    buildRecap,
    closeSession,
    finishSession,
    getSession,
    listSessions,
    openSession,
    syncStep,
} from '../../echo/cook/session';
import { addRecipeToShopping, getRecipe } from '../recipes';
import { newTimer } from '../timers/service';
import { primaryDurationMs, shortDuration } from './steps';

/** A quantity as the panels print it (`0.5` -> `0,5`, integers bare). */
function amountText(quantity: number): string {
    return String(Math.round(quantity * 100) / 100).replace('.', ',');
}

/**
 * One ingredient as the panel and the 3.5-inch aux view print it: the amount
 * first ("200 g farine"), the name last, the note in parentheses. Both panels
 * show the string verbatim (`echo_screen_aux.cpp`), so the **server** owns the
 * format — one line here and one recipe detail on the browser, never two
 * renderings.
 */
function ingredientLine(ingredient: RecipeIngredient): string {
    const amount = [
        ingredient.quantity !== undefined ? amountText(ingredient.quantity) : '',
        ingredient.unit ?? '',
    ]
        .filter(Boolean)
        .join(' ');
    const name = ingredient.note
        ? `${ingredient.name} (${ingredient.note})`
        : ingredient.name;
    return amount ? `${amount} ${name}` : name;
}

/**
 * The timer button of one step: the delay the voice path would start
 * (`primaryDurationMs`, the longest duration the sentence names) and the text
 * the panel prints ("1 h 30"), or `null` when the step names no duration — a
 * step with no time has no button.
 *
 * The panel posts that `ms` straight back to `cook/:id/timer`, so a tapped
 * button starts exactly the timer a spoken "mets un minuteur" would.
 */
function stepTimer(step: string): { ms: number; text: string } | null {
    const ms = primaryDurationMs(step);
    return ms === undefined ? null : { ms, text: shortDuration(ms) };
}

/**
 * A session as JSON (no per-step timestamps table, just the useful view).
 *
 * `stepTexts` and `ingredients` are what the Echo's C++ pages render: the
 * overview prints the steps and the 3.5-inch panel the ingredients, so the
 * session must carry them, not just their counts (`echo_screen_rest.cpp`).
 * `stepTimers` is the same idea for the step view's timer button: one entry per
 * step, the delay to start and the text to print.
 */
function publicSession(key: string) {
    const session = getSession(key);
    if (!session) return null;
    return {
        mac: session.key,
        recipeId: session.recipeId,
        title: session.title,
        step: session.stepIndex + 1,
        steps: session.steps.length,
        stepTexts: session.steps,
        stepTimers: session.steps.map(stepTimer),
        ingredients: session.ingredients.map(ingredientLine),
        startedAt: session.startedAt,
        finishedAt: session.finishedAt,
        timers: session.timers.length,
        notes: session.notes.map((note) => note.text),
        ...(session.finishedAt ? { recap: buildRecap(session) } : {}),
    };
}

const routes: RestApis = {
    cook: {
        get: {
            handler: async () => ({
                sessions: listSessions().map((session) => publicSession(session.key)),
            }),
            description: 'Live cooking sessions (in memory, per device)',
        },
    },

    'cook/:id': {
        get: {
            handler: async ({ params }) => publicSession(params.id),
            description: 'The cooking session of one device',
        },
        delete: {
            handler: async ({ params }) => {
                const closed = closeSession(params.id);
                return { closed };
            },
            description: 'End the session and publish the idle UI',
        },
    },

    'cook/:id/open': {
        post: {
            handler: async ({ params, body, ip }) => {
                const id = String(body?.recipeId ?? body?.id ?? '').trim();
                if (!id) return { ok: false, error: 'missing recipeId' };
                const record = await getRecipe(id);
                if (!record) return { ok: false, error: 'recipe not found' };
                // `ip` links the socket address so a voice turn finds the session
                // without a settings lookup (`getSessionByEchoIp`).
                const session = openSession(params.id, record, Date.now(), ip);
                return { ok: !!session, session: publicSession(params.id) };
            },
            description: 'Start cooking a stored recipe: {recipeId}',
        },
    },

    'cook/:id/timer': {
        post: {
            handler: async ({ params, body, ip }) => {
                const ms = Number(body?.ms ?? body?.durationMs);
                const label =
                    typeof body?.label === 'string' ? body.label.trim() : undefined;
                const result = newTimer({
                    durationMs: Number.isFinite(ms) ? ms : undefined,
                    label,
                    echoIp: ip,
                });
                if ('reason' in result) {
                    throw new HttpError(400, `Timer refused: ${result.reason}`);
                }
                // The timer is a household reminder; the note is what the recap
                // shows ("the pâtes timer ran during this dish").
                addTimerNote(params.id, {
                    label,
                    ms: result.timer.durationMs,
                    at: Date.now(),
                });
                return { ok: true, timer: result.timer };
            },
            description:
                'Start a cooking timer on a session: {ms,label}; a label replaces the live timer of the same name',
        },
    },

    'cook/:id/note': {
        post: {
            handler: async ({ params, body }) => {
                const text = String(body?.text ?? '').trim();
                addNote(params.id, text);
                return { ok: true, noted: !!text };
            },
            description: 'Add a note to the session: {text}',
        },
    },

    'cook/:id/shopping': {
        post: {
            handler: async ({ params, body }) => {
                // Default to the recipe of the live session so a bare tap works.
                const session = getSession(params.id);
                const recipeId =
                    String(body?.recipeId ?? body?.id ?? '').trim() ||
                    session?.recipeId ||
                    '';
                if (!recipeId) throw new HttpError(400, 'needs a recipe id');
                const added = await addRecipeToShopping(recipeId);
                return { ok: true, added };
            },
            description: 'Add the session recipe to the shopping list: {recipeId?}',
        },
    },

    'cook/:id/step': {
        post: {
            handler: async ({ params, body }) => {
                const session = syncStep(params.id, Number(body?.index));
                if (!session) return { ok: false, error: 'no session' };
                return { ok: true, session: publicSession(params.id) };
            },
            description: 'Move to a step (0-based) and publish it',
        },
    },

    'cook/:id/finish': {
        post: {
            handler: async ({ params }) => {
                const session = finishSession(params.id);
                if (!session) return { ok: false, error: 'no session' };
                return { ok: true, session: publicSession(params.id) };
            },
            description: 'Finish the dish and publish the recap',
        },
    },
};

export default routes;