/**
 * The cooking skill, as the voice sees it.
 *
 * "J'ai ajoute les oignons" is not a device command: it is the cook narrating
 * what they just did, and the answer is always the same shape — remember it,
 * move on, start the timer the step asks for, and say what comes next. The same
 * four tools also let a recipe be started by name ("cuisine le gratin").
 *
 * The screen is republished after every change, so the two panels follow the
 * conversation (`echo/cook/publish.ts`).
 */
import { Tools } from '../../../types';
import { publishCookUi } from '../../../echo/cook/publish';
import {
    addNote,
    addTimerNote,
    finishSession,
    openSession,
    resolveSessionKey,
    sessionForEcho,
    CookSession,
    syncStep,
} from '../../../echo/cook';
import { findRecipeByTitle } from '../../../skills/recipes';
import { foldSentence, matchIngredient, primaryDurationMs } from '../../../skills/cook/steps';
import { newTimer } from '../../../skills/timers/service';
import { formatDuration } from '../../../skills/timers/service.logic';
import { t } from '../langs';

interface CookRequest {
    freeText?: string;
    slots?: { text?: string };
    user?: string;
    sessionId?: string;
    echoIp?: string;
}

/** A spoken answer is one TTS turn; keep it short enough to stay one. */
const MAX_SPOKEN = 320;

function say(text: string): string {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    return clean.length <= MAX_SPOKEN ? clean : `${clean.slice(0, MAX_SPOKEN - 3)}...`;
}

/** What the cook said, from the `text` slot or the whole sentence. */
function saidText(req: CookRequest): string {
    return String(req?.slots?.text ?? req?.freeText ?? '').trim();
}

/** The step on screen, with a preview of the next one. */
function speakStep(session: CookSession): string {
    const index = session.stepIndex + 1;
    const total = session.steps.length;
    const step = session.steps[session.stepIndex] ?? '';
    const next = session.steps[session.stepIndex + 1];
    return say(
        next
            ? t('cook.step', { index, total, step, next })
            : t('cook.lastStep', { index, total, step })
    );
}

/**
 * The timer a completed step asks for, when it names a duration.
 *
 * The label is what the cook said (the ingredient) rather than the sentence, so
 * the ringtone announcement is "Minuteur pour les oignons" and not a paragraph.
 */
function startStepTimer(
    session: CookSession,
    label: string,
    echoIp?: string
): string | undefined {
    const durationMs = primaryDurationMs(session.steps[session.stepIndex] ?? '');
    if (!durationMs) return undefined;

    const result = newTimer({ durationMs, label, echoIp });
    if (!result.ok) return undefined;

    addTimerNote(session.key, {
        label,
        ms: result.timer.durationMs,
        at: Date.now(),
    });
    return formatDuration(result.timer.durationMs);
}

export const tools: Tools = {
    /** "cuisine le gratin dauphinois" — pick a stored recipe and start it. */
    startCooking: {
        exec: async (req: CookRequest) => {
            const query = saidText(req);
            if (!query) return false;

            const record = await findRecipeByTitle(query);
            if (!record) return t('cook.unknownRecipe', { query });

            const key = await resolveSessionKey(req?.echoIp);
            const session = openSession(key, record, Date.now(), req?.echoIp);
            if (!session) return t('cook.noDevice');

            await publishCookUi(session.key);
            return say(
                session.steps.length
                    ? t('cook.started', {
                          title: session.title,
                          step: session.steps[0],
                      })
                    : t('cook.startedNoSteps', { title: session.title })
            );
        },
    },

    /**
     * "j'ai ajoute les oignons" — record it, advance, start the step's timer.
     *
     * The ingredient names the timer; the step being on screen is what we
     * advance. An ingredient that belongs to a later step is remembered but does
     * not skip ahead — the cook is prepping, not jumping.
     */
    cookProgress: {
        exec: async (req: CookRequest) => {
            const session = await sessionForEcho(req?.echoIp);
            if (!session) return t('cook.noSession');

            const said = saidText(req);
            const matched = said ? matchIngredient(said, session.ingredients) : -1;
            const ingredient = matched >= 0 ? session.ingredients[matched].name : '';
            const currentStep = foldSentence(session.steps[session.stepIndex] ?? '');
            const onCurrentStep =
                !!ingredient && currentStep.includes(foldSentence(ingredient));

            if (said) addNote(session.key, said);

            if (ingredient && !onCurrentStep) {
                // Prepped ahead of the recipe: remember it, stay on the step.
                return say(t('cook.notedAhead', { text: ingredient })) + ' ' + speakStep(session);
            }

            const label = ingredient || `etape ${session.stepIndex + 1}`;
            const timer = startStepTimer(session, label, req?.echoIp);

            if (session.stepIndex < session.steps.length - 1) {
                syncStep(session.key, session.stepIndex + 1);
            }
            await publishCookUi(session.key);

            const next = speakStep(session);
            return timer ? say(t('cook.withTimer', { duration: timer, label })) + ' ' + next : next;
        },
    },

    /** "et ensuite ?", "on fait quoi maintenant" — read the current step. */
    cookNext: {
        exec: async (req: CookRequest) => {
            const session = await sessionForEcho(req?.echoIp);
            if (!session) return t('cook.noSession');
            return speakStep(session);
        },
    },

    /** "j'ai fini" — close the dish and put the recap on screen. */
    cookFinish: {
        exec: async (req: CookRequest) => {
            const session = await sessionForEcho(req?.echoIp);
            if (!session) return t('cook.noSession');

            const finished = finishSession(session.key);
            const totalMs = (finished?.finishedAt ?? Date.now()) - session.startedAt;
            await publishCookUi(session.key);
            return say(
                t('cook.finished', {
                    title: session.title,
                    duration: formatDuration(totalMs),
                })
            );
        },
    },
};

export default tools;