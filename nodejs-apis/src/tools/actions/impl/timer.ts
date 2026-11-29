/**
 * Timers, in two deliberately different flavours:
 *
 * - `wait` — a **blocking** delay: the turn does not answer until it elapses.
 *   That is exactly what an automation action node needs ("attend 5 minutes" as
 *   one step of a graph, awaited by the walker). Unchanged.
 * - `setTimer` / `askTimers` / `cancelTimer` — a live household reminder: it
 *   answers at once and speaks when it rings (see `skills/timers/`).
 */
import { Timer, Tools } from '../../../types';
import {
    cancelTimer as cancelTimers,
    listTimers,
    newTimer,
} from '../../../skills/timers/service';
import {
    formatDuration,
    MAX_TIMER_MS,
    spokenTimer,
} from '../../../skills/timers/service.logic';
import { t } from '../langs';

interface WaitRequest {
    freeText: string;
    slots?: {
        timeUnit: 'hour' | 'min' | 'sec';
        text?: string;
        number?: string;
    };
}

interface TimerRequest {
    freeText?: string;
    slots?: {
        timeUnit?: 'hour' | 'min' | 'sec';
        text?: string;
        number?: string;
    };
    user?: string;
    sessionId?: string;
    echoIp?: string;
}

/**
 * The label is the NLU's `text` slot, taken as is: filling words ("pour", "des",
 * "les"…) are already gone at extraction time (`ai/nlu/utils.ts`), so there is
 * nothing left to clean here.
 */
export const tools: Tools = {
    /**
     * Blocking delay — used by automation action nodes, where the walker awaits
     * the answer. A spoken request sets a timer (`setTimer`) instead.
     */
    wait: {
        exec: async (req: WaitRequest) => {
            const amount = req.slots?.number ?? req.slots?.text;
            if (!req.slots?.timeUnit || !amount) return false;
            const unit = req.slots.timeUnit;
            const time =
                Number(amount) *
                (unit === 'hour' ? 3600 : unit === 'min' ? 60 : 1);
            if (Number.isNaN(time)) return false;

            return new Promise((res, rej) => {
                setTimeout(() => {
                    res(true);
                }, time * 1000);
            });
        },
    },

    setTimer: {
        exec: async (req: TimerRequest) => {
            const result = newTimer({
                slots: req?.slots,
                label: req?.slots?.text,
                user: req?.user,
                echoIp: req?.echoIp,
            });

            if (result.ok) {
                const duration = formatDuration(result.timer.durationMs);
                return result.timer.label
                    ? t('timer.setLabel', {
                          duration,
                          label: result.timer.label,
                      })
                    : t('timer.set', { duration });
            }

            // `'reason' in result`: this project compiles without
            // `strictNullChecks`, where a boolean discriminant is not narrowed.
            if ('reason' in result && result.reason === 'too-long') {
                return t('timer.tooLong', {
                    duration: formatDuration(MAX_TIMER_MS),
                });
            }
            return false;
        },
    },

    askTimers: {
        exec: async () => {
            const timers = listTimers();
            if (!timers.length) return t('timer.none');

            const items = timers
                .map((timer) => spokenTimer(timer.remainingMs, timer.label))
                .join(', ');
            return t('timer.list', { items });
        },
    },

    cancelTimer: {
        exec: async (req: TimerRequest) => {
            const label = req?.slots?.text;
            const live = listTimers();

            // Unnamed request with several live timers: the user has to say
            // which one — we never guess between two reminders.
            if (!label && live.length > 1) {
                return t('timer.cancelledWhich', {
                    count: live.length,
                    items: live
                        .map((timer) =>
                            spokenTimer(timer.remainingMs, timer.label)
                        )
                        .join(', '),
                });
            }

            const cancelled: Timer[] = label
                ? cancelTimers(label)
                : live.length
                  ? cancelTimers(live[0].id)
                  : [];
            if (!cancelled.length) return t('timer.cancelledNone');

            const named = cancelled.find((timer) => timer.label)?.label;
            return named
                ? t('timer.cancelledLabel', { label: named })
                : t('timer.cancelled');
        },
    },
};

export default tools;
