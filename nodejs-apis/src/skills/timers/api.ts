/**
 * Timers REST API.
 *
 * The voice and the agent are the normal entry points; these routes exist so
 * the web UI and scripts can set, list and cancel a reminder too. Timers are in
 * memory: a restart drops them, and `GET /api/timers` then answers an empty list
 * (there is nothing to persist). The same route also returns `finished`, the
 * last rings (`TIMER_HISTORY`), so the web UI can show a short history.
 */
import { HttpError } from '../../errors';
import { RestApis } from '../../types';
import {
    cancelTimer,
    lastFinishedTimers,
    listTimers,
    newTimer,
} from './service';

/** Accepted shapes: `{seconds}`, `{minutes}` or `{durationMs}`. */
function bodyDurationMs(body: any): number | undefined {
    const seconds = Number(body?.seconds);
    if (Number.isFinite(seconds) && seconds > 0) {
        return Math.round(seconds * 1000);
    }
    const minutes = Number(body?.minutes);
    if (Number.isFinite(minutes) && minutes > 0) {
        return Math.round(minutes * 60 * 1000);
    }
    const ms = Number(body?.durationMs);
    if (Number.isFinite(ms) && ms > 0) return Math.round(ms);
    return undefined;
}

const routes: RestApis = {
    timers: {
        get: {
            handler: async () => ({
                timers: listTimers(),
                finished: lastFinishedTimers(),
            }),
            description: 'List the live timers and the last rings (in memory)',
        },
        post: {
            handler: async ({ body }) => {
                const result = newTimer({
                    durationMs: bodyDurationMs(body),
                    label:
                        typeof body?.label === 'string' ? body.label : undefined,
                    user:
                        typeof body?.user === 'string' ? body.user : undefined,
                });
                if ('reason' in result) {
                    throw new HttpError(400, `Timer refused: ${result.reason}`);
                }
                return { timer: result.timer };
            },
            description: 'Create a timer (seconds, minutes or durationMs)',
        },
    },
    'timers/:id': {
        delete: {
            handler: async ({ params }) => ({
                cancelled: cancelTimer(params.id),
            }),
            description: 'Cancel a timer by id or by label',
        },
    },
};

export default routes;
