/**
 * The `cook.*` actions a bundle can `call`.
 *
 * Everything a tap needs locally stays on the device (`navigate`, `show`,
 * `reload`); these handlers are the handful that need the brain: selecting a
 * recipe, keeping Charlie's session on the same step as the screen, starting or
 * cancelling a timer, finishing the dish.
 *
 * They are registered on import, like the `ui.enter`/`ui.leave` defaults in
 * `echo/ui/actions.ts`. Selection and finish republish the bundle (a new page
 * set and new defaults); stepping by touch does not — `cook.sync` only records
 * the index so a voice question and the next publish agree with the screen.
 */
import { addRecipeToShopping, getRecipe } from '../../skills/recipes';
import {
    cancelAll,
    cancelTimer as cancelTimers,
    listTimers,
    newTimer,
} from '../../skills/timers/service';
import { logEcho } from '../logs';
import { registerUiAction, UiActionContext } from '../ui/actions';
import { publishCookUi } from './publish';
import {
    addNote,
    addTimerNote,
    closeSession,
    finishSession,
    getSession,
    openSession,
    syncStep,
} from './session';

/** A numeric parameter, or `fallback` when it is missing or not a number. */
function numberParam(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

async function republish(ctx: UiActionContext, what: string): Promise<void> {
    await publishCookUi(ctx.mac);
    logEcho(ctx.ip ?? '', `[cook] ${what} (${ctx.mac})`);
}

registerUiAction('cook.open', async (params, ctx) => {
    const id = String(params?.id ?? '').trim();
    if (!id) throw new Error('cook.open needs a recipe id');

    const record = await getRecipe(id);
    if (!record) throw new Error(`no recipe ${id}`);

    const session = openSession(ctx.mac, record, Date.now(), ctx.ip);
    if (!session) throw new Error('could not open the session');

    await republish(ctx, `open ${session.title}`);
    return { recipeId: session.recipeId, steps: session.steps.length };
});

registerUiAction('cook.sync', (params, ctx) => {
    const session = syncStep(ctx.mac, numberParam(params?.index, 0));
    return { index: session?.stepIndex ?? 0 };
});

registerUiAction('cook.goto', async (params, ctx) => {
    const session = syncStep(ctx.mac, numberParam(params?.index, 0));
    if (!session) return { index: null };
    await republish(ctx, `step ${session.stepIndex + 1}`);
    return { index: session.stepIndex };
});

registerUiAction('cook.finish', async (_params, ctx) => {
    const session = finishSession(ctx.mac);
    if (!session) return { finished: false };
    await republish(ctx, 'finished');
    return { finished: true, totalMs: (session.finishedAt ?? 0) - session.startedAt };
});

registerUiAction('cook.close', async (_params, ctx) => {
    closeSession(ctx.mac);
    await republish(ctx, 'closed');
    return { closed: true };
});

registerUiAction('cook.refresh', async (_params, ctx) => {
    await publishCookUi(ctx.mac);
    return { refreshed: true };
});

registerUiAction('cook.note', (params, ctx) => {
    addNote(ctx.mac, String(params?.text ?? ''));
    return { noted: true };
});

registerUiAction('cook.timer', (params, ctx) => {
    const durationMs = numberParam(params?.ms, 0);
    const label = String(params?.label ?? '').trim() || undefined;
    const result = newTimer({ durationMs, label, echoIp: ctx.ip });
    if (!result.ok) {
        // `'reason' in result`: this project compiles without
        // `strictNullChecks`, where the boolean discriminant is not narrowed.
        const reason = 'reason' in result ? result.reason : 'missing';
        throw new Error(`timer refused: ${reason}`);
    }
    addTimerNote(ctx.mac, { label, ms: result.timer.durationMs, at: Date.now() });
    return { timer: result.timer };
});

registerUiAction('cook.cancelTimer', (params) => {
    const slot = numberParam(params?.slot, 0);
    if (slot < 0) {
        return { cancelled: cancelAll() };
    }
    // Slots are the live order the screen shows (soonest first).
    const target = listTimers()[slot];
    if (!target) return { cancelled: 0 };
    return { cancelled: cancelTimers(target.id).length };
});

registerUiAction('cook.addToShopping', async (params, ctx) => {
    const id = String(params?.id ?? '').trim();
    const session = getSession(ctx.mac);
    const recipeId = id || session?.recipeId || '';
    if (!recipeId) throw new Error('cook.addToShopping needs a recipe id');
    return addRecipeToShopping(recipeId);
});