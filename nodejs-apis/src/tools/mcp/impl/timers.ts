import { z } from 'zod';
import { Timer, Tools } from '../../../types';
import {
    cancelTimer,
    listTimers,
    newTimer,
} from '../../../skills/timers/service';
import { MAX_TIMER_MS } from '../../../skills/timers/service.logic';

/** Live timers, as the model needs them (id, label, remaining time). */
function describe(timers: Timer[]): string {
    return JSON.stringify({
        count: timers.length,
        timers: timers.map((timer) => ({
            id: timer.id,
            label: timer.label,
            remainingSeconds: Math.round(timer.remainingMs / 1000),
            totalSeconds: Math.round(timer.durationMs / 1000),
        })),
    });
}

const tools: Tools = {
    'set-timer': {
        description:
            'Set a reminder timer that Charlie will announce out loud when it expires ("rappelle-moi dans 10 minutes", "mets un minuteur de 5 minutes pour les pâtes"). Convert the delay to seconds; a timer is in-memory only and never survives a restart.',
        inputSchema: {
            seconds: z.number().describe('Delay before the reminder, in seconds'),
            label: z
                .string()
                .optional()
                .describe(
                    'What the timer is for, two or three words ("pâtes", "four", "pizza")'
                ),
        },
        exec: async ({ seconds, label }, ctx) => {
            const result = newTimer({
                durationMs: Math.round(Number(seconds ?? 0) * 1000),
                label,
                user: ctx?.user,
                echoIp: ctx?.echoIp,
            });

            // `'reason' in result`: without `strictNullChecks` the boolean
            // discriminant is not narrowed (see the action of the same name).
            if ('reason' in result) {
                return result.reason === 'too-long'
                    ? `Too long: the longest timer is ${Math.round(
                          MAX_TIMER_MS / 60000
                      )} minutes.`
                    : 'No usable duration: pass a positive number of seconds.';
            }

            const timer = result.timer;
            return `Timer set for ${Math.round(
                timer.durationMs / 1000
            )} s${timer.label ? ` (${timer.label})` : ''}; it will be announced when it expires.`;
        },
    },
    'list-timers': {
        description:
            'List the live timers with the time left on each one. Timers are in memory: a restart forgets them.',
        inputSchema: {},
        exec: async () => describe(listTimers()),
    },
    'cancel-timer': {
        description:
            'Cancel a live timer, by its id or by its label (all the timers of that label).',
        inputSchema: {
            id: z.string().optional().describe('Id of the timer'),
            label: z.string().optional().describe('Label of the timer'),
        },
        exec: async ({ id, label }) => {
            const cancelled = cancelTimer(id ?? label);
            return cancelled.length
                ? `Cancelled ${cancelled.length} timer(s).`
                : 'No timer matched.';
        },
    },
};

export default tools;
