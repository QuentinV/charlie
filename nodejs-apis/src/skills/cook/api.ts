/**
 * REST surface of the cooking skill.
 *
 * The Echo's panels drive the normal path (`cook.*` UI actions + voice), but the
 * web app, a script or a test must be able to look at a session and move it
 * without a device in the loop. Every route goes through the same module the
 * device hits, so there is one definition of "open", "step" and "finish".
 *
 * Sessions are in memory, keyed by the device MAC (`echo/cook/session.ts`).
 */
import { RestApis } from '../../types';
import { publishCookUi } from '../../echo/cook/publish';
import {
    buildRecap,
    closeSession,
    finishSession,
    getSession,
    listSessions,
    openSession,
    syncStep,
} from '../../echo/cook/session';
import { getRecipe } from '../recipes';

/** A session as JSON (no per-step timestamps table, just the useful view). */
function publicSession(key: string) {
    const session = getSession(key);
    if (!session) return null;
    return {
        mac: session.key,
        recipeId: session.recipeId,
        title: session.title,
        step: session.stepIndex + 1,
        steps: session.steps.length,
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
                const published = closed ? await publishCookUi(params.id) : null;
                return { closed, published };
            },
            description: 'End the session and publish the idle UI',
        },
    },

    'cook/:id/open': {
        post: {
            handler: async ({ params, body }) => {
                const id = String(body?.recipeId ?? body?.id ?? '').trim();
                if (!id) return { ok: false, error: 'missing recipeId' };
                const record = await getRecipe(id);
                if (!record) return { ok: false, error: 'recipe not found' };
                const session = openSession(params.id, record);
                const published = await publishCookUi(params.id);
                return { ok: !!session && published.ok, session: publicSession(params.id) };
            },
            description: 'Start cooking a stored recipe: {recipeId}',
        },
    },

    'cook/:id/step': {
        post: {
            handler: async ({ params, body }) => {
                const session = syncStep(params.id, Number(body?.index));
                if (!session) return { ok: false, error: 'no session' };
                const published = await publishCookUi(params.id);
                return { ok: published.ok, session: publicSession(params.id) };
            },
            description: 'Move to a step (0-based) and publish it',
        },
    },

    'cook/:id/finish': {
        post: {
            handler: async ({ params }) => {
                const session = finishSession(params.id);
                if (!session) return { ok: false, error: 'no session' };
                const published = await publishCookUi(params.id);
                return { ok: published.ok, session: publicSession(params.id) };
            },
            description: 'Finish the dish and publish the recap',
        },
    },
};

export default routes;