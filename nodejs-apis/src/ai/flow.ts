import { getActions } from '../tools/actions';
import { ToolExecutionContext, Tools } from '../types';
import {
    carryOverCandidates,
    continuationTarget,
    findIntent,
    firstTrigger,
    Intent,
} from './nlu/nlu';
import { ConversationContext } from './memory.types';
import * as pending from './pending';
import * as router from './nlu/router';
import { RouterVerdict } from './nlu/router';
import {
    describeContexts,
    describeFocus,
    describeTurn,
    traceEnabled,
} from './nlu/trace';
import * as undo from './undo';
import { log } from '../manager/services/activities';
import { settings } from '../manager/services/settings';
import { chat } from './llm';
import { tts } from './tts';
import * as voiceProfile from './voiceProfile';
import * as memory from './memory';
import { expectsFollowUp } from './conversation';
import { pick, t } from '../tools/actions/langs';
import { ResolvedSkillContexts, resolveSkillContexts } from '../skills';
import { v4 as uuid } from 'uuid';

export { expectsFollowUp };

/** Skill contexts of a turn with no active context. */
const EMPTY_CONTEXTS: ResolvedSkillContexts = {
    names: [],
    prompts: [],
    focus: {},
};

/**
 * Write one line to the activity log, best-effort: a failing log must never
 * break a turn — the assistant is answering a person, not auditing itself.
 */
function trace(message: string): void {
    // `Promise.resolve` around it: a logger that fails — or a stub that returns
    // nothing — must never break the turn.
    void Promise.resolve(log('nlu-context', message)).catch(() => undefined);
}

/** Short acknowledgement label shown on the echo screen. */
export function shortTextFor(result: unknown): string {
    if (result === null) return t('answers.short.unknown');
    if (result === false) return t('answers.short.impossible');
    return t('answers.short.done');
}

/** Full answer spoken back to the user. */
export function longTextFor(result: unknown): string {
    if (typeof result === 'string') return result;
    if (result === null) return pick('answers.unknown');
    if (result === false) return pick('answers.impossible');
    return pick('answers.done');
}

/** Outcome label recorded in the conversation log for an executed intent. */
function actionOutcome(response: unknown): string {
    if (response === true) return 'done';
    if (response === false) return 'not-possible';
    if (typeof response === 'string') return 'answered';
    return 'none';
}

// Minimum number of quality retries for the same sentence before giving up.
const MAX_SAMPLE_RETRIES = voiceProfile.MAX_SAMPLE_RETRIES;

/**
 * Prompt asking for the sample at `index`. The sentence is spoken verbatim by
 * TTS: it is what the user has to repeat, so it must never be paraphrased.
 */
function samplePrompt(name: string | undefined, index: number): string {
    const sentence = voiceProfile.sentenceFor(index);
    if (index <= 0) {
        return t('profile.firstSentence', { name, sentence });
    }
    if (index === voiceProfile.BASE_SAMPLE_COUNT - 1) {
        return t('profile.lastSentence', { sentence });
    }
    if (index < voiceProfile.BASE_SAMPLE_COUNT) {
        return t('profile.nextSentence', { sentence });
    }
    return t('profile.extraSentence', { sentence });
}

export interface AskOptions {
    log?: boolean;
    /** Stable id used to keep the LLM conversation memory across turns. */
    sessionId?: string;
    /** Name of the speaker recognized through the voice profile, if any. */
    user?: string;
    /** Raw PCM16 (16kHz, mono) audio of the current utterance, if available. */
    audio?: Buffer;
    /**
     * Ip of the echo device the utterance came from, when there is one. Carried
     * so a tool that speaks later (a timer) announces on that echo first.
     */
    echoIp?: string;
    /**
     * What the caller is showing right now (web route, echo screen). It is the
     * strongest conversation context: with the shopping list on screen, "coche
     * le lait" needs no prior turn.
     */
    screen?: string;
    /** Room the utterance came from, when known. */
    room?: string;
}

/**
 * Handle the multi-turn voice profile registration when one is pending for
 * the session. Returns the answer to speak, or `undefined` when the utterance
 * is not part of a registration and should flow through the normal pipeline.
 *
 * Flow: name → 3 sentences (the last one held out as a verification) → up to
 * 2 extra sentences when the profile is not convincing. Every prompt is
 * spoken by TTS (`answer()` routes the returned string through `tts`), which
 * is how the user hears the sentence to repeat.
 */
async function handlePendingRegistration(
    sessionId: string,
    text: string,
    audio: Buffer
): Promise<string | boolean | undefined> {
    const pending = voiceProfile.getPending(sessionId);
    if (!pending) return undefined;

    // "annule" / "laisse tomber": never enrol a sentence spoken for another
    // reason.
    if (voiceProfile.isAbortPhrase(text)) {
        voiceProfile.clearPending(sessionId);
        return t('profile.aborted');
    }

    if (pending.phase === 'name') {
        const name = voiceProfile.extractName(text);
        if (!name) {
            return t('profile.askNameAgain');
        }
        voiceProfile.advanceToSample(sessionId, name);
        return samplePrompt(name, 0);
    }

    // phase === 'sample'
    const name = pending.name;
    if (!name) {
        voiceProfile.clearPending(sessionId);
        return false;
    }

    const stats = voiceProfile.audioStats(audio);
    if (!stats.usable) {
        const rejections = voiceProfile.markRejectedSample(sessionId);
        if (rejections >= MAX_SAMPLE_RETRIES) {
            voiceProfile.clearPending(sessionId);
            return t('profile.notConfirmed');
        }
        return t('profile.notHeard', {
            sentence: voiceProfile.sentenceFor(
                voiceProfile.getSamples(sessionId).length
            ),
        });
    }

    const attempts = voiceProfile.addSample(sessionId, audio);
    if (attempts < voiceProfile.BASE_SAMPLE_COUNT) {
        return samplePrompt(name, attempts);
    }

    const report = await voiceProfile.enroll(
        name,
        voiceProfile.getSamples(sessionId)
    );
    const step = voiceProfile.nextStep(report, attempts);

    if (step === 'done') {
        voiceProfile.clearPending(sessionId);
        return t('profile.enrolled', { name });
    }

    if (step === 'retry') {
        // The profiler refused the recording itself: drop it and ask for the
        // same sentence again, not the next one.
        voiceProfile.popSample(sessionId);
        const rejections = voiceProfile.markRejectedSample(sessionId);
        if (rejections >= MAX_SAMPLE_RETRIES) {
            voiceProfile.clearPending(sessionId);
            return t('profile.notConfirmed');
        }
        return t('profile.notHeard', {
            sentence: voiceProfile.sentenceFor(
                voiceProfile.getSamples(sessionId).length
            ),
        });
    }

    if (step === 'more') {
        return samplePrompt(name, attempts);
    }

    voiceProfile.clearPending(sessionId);
    return report ? t('profile.notConfirmed') : t('profile.serviceDown');
}

export async function ask(
    text: string,
    options?: AskOptions
): Promise<string | boolean | null | void> {
    const isLog = options?.log ?? true;
    const sessionId = options?.sessionId;
    const audio = options?.audio;
    /** Skill contexts of the turn; empty until resolved below. */
    let skill: ResolvedSkillContexts = EMPTY_CONTEXTS;
    /** How the context resolved: the stage, the focus it started from, the router. */
    let via: string | undefined;
    let focusIn: Partial<ConversationContext> | undefined;
    let verdict: RouterVerdict | undefined;

    try {
        // A voice profile registration in progress consumes the next
        // utterance(s): first the name, then the repeated voice sample.
        if (audio && sessionId) {
            const handled = await handlePendingRegistration(
                sessionId,
                text,
                audio
            );
            if (handled !== undefined) {
                return handled;
            }
        }

        const actions: Tools = await getActions();

        const scope = { user: options?.user, sessionId };

        // A question the assistant asked ("précise la pièce") consumes this
        // utterance: the answer fills the slot and re-runs the original intent.
        // Typed as `Intent`: `PendingAnswer` is one (name + slots), and the union
        // is what hid the trigger the trace needs.
        let res: Intent | undefined = pending.answer(scope, text);
        if (res) {
            via = 'pending';
            trace(`pending: "${text}" answered → ${res.name}`);
        }

        if (!res) {
            // What the turn is *about*: the stored focus, plus what the screen
            // and the room say right now. The screen is the strongest signal
            // (the user is looking at the shopping list), so it wins the
            // workspace for this turn — without persisting it.
            const screenWorkspace = options?.screen
                ? memory.WORKSPACE_BY_SCREEN[options.screen]
                : undefined;
            const focus = {
                ...memory.peekContext(scope),
                ...(options?.screen ? { screen: options.screen } : {}),
                ...(options?.room ? { room: options.room } : {}),
                ...(screenWorkspace ? { workspace: screenWorkspace } : {}),
            };
            focusIn = focus;
            if (traceEnabled()) {
                trace(
                    `focus-in: ${describeFocus(focus)}${
                        screenWorkspace ? ` (screen → ${screenWorkspace})` : ''
                    }`
                );
            }

            // Skill contexts (a dish in progress, a list being edited…). The
            // focus is read here, once, and handed in: contexts stay pure.
            skill = await resolveSkillContexts({
                echoIp: options?.echoIp,
                user: options?.user,
                sessionId,
                screen: options?.screen,
                room: options?.room,
                focus,
            }).catch(() => EMPTY_CONTEXTS);

            // First NLU for quick win
            res = findIntent(text, {
                contexts: skill.names,
                focus: skill.focus,
                // The trigger and its score feed the trace (and the fuzzy-win
                // miner); nothing about the match itself depends on it.
                withConfidence: true,
            });
            if (res) via = 'intent';
            if (traceEnabled()) {
                trace(
                    `contexts: ${describeContexts(
                        skill.names,
                        skill.workspace,
                        skill.focus,
                        focus.workspace
                    )}`
                );
            }

            // "et le salon aussi": re-apply the previous intent to the new
            // target. **One frame, every workspace** — it used to be a
            // `repeatLast` intent declared per workspace, which is why it
            // worked for devices and silently failed for the shopping list:
            // "et aussi du chocolat" resolved to nothing at all. The vocabulary
            // of a continuation lives in `nlu.ts`, where the grammar lives.
            if (!res) {
                const last = focus.lastIntent;
                const trigger = last ? firstTrigger(last) : undefined;
                const target = continuationTarget(text);
                if (target && !trigger) {
                    if (traceEnabled()) {
                        trace(
                            `carry-over: "${target}" but no last intent to repeat`
                        );
                    }
                } else if (trigger && target) {
                    // A ladder, first match wins: the remainder as spoken (the
                    // verb was there), then with the trigger in front.
                    for (const candidate of carryOverCandidates(
                        trigger,
                        target
                    )) {
                        const matched = findIntent(candidate, {
                            contexts: skill.names,
                            focus: skill.focus,
                            withConfidence: true,
                        });
                        if (matched) {
                            res = matched;
                            via = 'carry-over';
                            if (traceEnabled()) {
                                trace(
                                    `carry-over: "${trigger}" + "${target}" → ${matched.name} ("${candidate}")`
                                );
                            }
                            break;
                        }
                    }
                    if (!res && traceEnabled()) {
                        trace(
                            `carry-over: "${trigger}" + "${target}" → no match`
                        );
                    }
                }
            }

            // Still nothing: the router gets the last word. It only guesses the
            // *workspace* (never an action) and only unlocks that workspace's
            // scoped intents — so a wrong guess cannot invent anything. The
            // deterministic path above always wins when it matched.
            if (!res) {
                verdict = router.explainWorkspace(text);
                const guess = verdict.accepted ? verdict : undefined;
                if (guess && guess.workspace !== skill.workspace) {
                    const retry = await resolveSkillContexts({
                        echoIp: options?.echoIp,
                        user: options?.user,
                        sessionId,
                        screen: options?.screen,
                        room: options?.room,
                        focus: { ...focus, workspace: guess.workspace },
                    }).catch(() => EMPTY_CONTEXTS);

                    const routed = findIntent(text, {
                        contexts: retry.names,
                        focus: retry.focus,
                        withConfidence: true,
                    });
                    if (routed) {
                        res = routed;
                        skill = retry;
                        via = 'router';
                    } else if (traceEnabled()) {
                        // The router was sure and had nothing to unlock: either
                        // the workspace ships no context, or its vocabulary does
                        // not cover this phrasing. Both are worth seeing — this
                        // is the line that was missing while a 1.00/1.00 verdict
                        // produced nothing at all.
                        trace(
                            `router: switch(→${guess.workspace}) → nothing to unlock (contexts=[${retry.names.join(',')}])`
                        );
                    }
                } else if (traceEnabled() && guess) {
                    // The router is most valuable when it *agrees*: it is
                    // saying "this utterance belongs to the workspace you are
                    // already in". Nothing to switch — which is why the trace
                    // has to say so, instead of printing nothing at all.
                    trace(
                        `router: agrees with ws=${skill.workspace} — nothing to switch`
                    );
                }
            }
        }

        // "non, pas ça": take back the last reversible action. Only when one is
        // pending — otherwise the word keeps its ordinary meaning.
        if (res?.name === 'deny' || res?.name === 'undo') {
            const record = undo.takeUndo(scope);
            if (record) {
                trace(`undo: "${text}" → took back ${record.label}`);
                await record.run();
                return record.reply;
            }
        }

        // One context line per turn: what was said, and how the context resolved.
        if (isLog) {
            trace(
                describeTurn({
                    text,
                    via: via ?? (res ? 'intent' : 'none'),
                    ...(res?.name ? { intent: res.name } : {}),
                    contexts: skill.names,
                    ...(skill.workspace ? { workspace: skill.workspace } : {}),
                    ...(focusIn?.workspace
                        ? { focusWorkspace: focusIn.workspace }
                        : {}),
                    ...(res?.trigger
                        ? {
                              match: {
                                  trigger: res.trigger,
                                  score: res.confidence,
                              },
                          }
                        : {}),
                    focus: focusIn,
                    router: verdict,
                })
            );
        }

        isLog && log('nlu', 'Find intent', { context: { text }, data: res });
        if (res?.name && actions[res.name]) {
            // Enrich the intent with memory (implicit device references,
            // learned preferences) before executing it.
            const view = await memory.getMemory({
                user: options?.user,
                sessionId,
            });
            const resolved = memory.resolveIntentWithMemory(res, view);
            const ctx: ToolExecutionContext = {
                user: options?.user,
                sessionId,
                memory: memory.conversationMemory(sessionId),
                echoIp: options?.echoIp,
            };
            const response = await actions[resolved.name].exec(
                {
                    ...resolved,
                    user: options?.user,
                    sessionId,
                    echoIp: options?.echoIp,
                },
                ctx
            );

            // NLU fragments belong to the conversation: the log lets later
            // turns (and the end-of-session summarizer) see what was executed.
            memory.logTurn(sessionId, options?.user, {
                role: 'action',
                intent: resolved.name,
                slots: resolved.slots,
                outcome: actionOutcome(response),
                at: Date.now(),
            });

            // Remember what the conversation is about, so the next turn's
            // context resolution can match an elliptical command.
            const workspace = memory.WORKSPACE_BY_INTENT[resolved.name];
            if (workspace) {
                memory.setContext(scope, {
                    workspace,
                    lastIntent: resolved.name,
                    lastSlots: resolved.slots,
                });
                if (traceEnabled()) {
                    trace(
                        `focus-out: ${describeFocus(memory.peekContext(scope))}`
                    );
                }
            }

            // Implicit preference learning: only from explicitly provided
            // values (computed on the original, unresolved intent).
            if (options?.user && response !== false && response !== null) {
                const learned = memory.learnedPreferences(res);
                if (Object.keys(learned).length) {
                    await memory.learnPreferences(options.user, learned);
                }
            }

            if (response === true) {
                return pick('answers.done');
            } else if (response === false) {
                return false;
            } else if (response !== null) {
                return response;
            }
        } else {
            isLog && log('nlu', `Cannot find intent for ${text}`);
        }
    } catch (e) {
        throw e;
    }

    if (settings.flow?.agentic?.enabled) {
        try {
            isLog && log('nlu', `Fallback to LLM`);
            const view = await memory.getMemory({
                user: options?.user,
                sessionId,
            });
            
            const blocks = [memory.renderMemory(view), ...skill.prompts];
            return await chat(sessionId ?? uuid(), text, undefined, {
                user: options?.user,
                memory: blocks.filter(Boolean).join('\n'),
                echoIp: options?.echoIp,
            });
        } catch (e) {
            throw e;
        }
    }

    return null;
}

export interface AnswerOptions extends AskOptions {
    /** TTS output format: raw PCM16 (`audio/L16`, default) or `audio/wav`. */
    audioType?: 'audio/L16' | 'audio/wav';
}

export interface AnswerResult {
    result: string | boolean | null | void;
    /** Short acknowledgement label (echo screen feedback). */
    short: string;
    /** Full answer text (spoken and/or displayed). */
    text: string;
    /** Synthesised audio, format given by `AnswerOptions.audioType`. */
    audio: Buffer;
    /**
     * Whether the echo device should keep the microphone open for a follow-up
     * turn (no wake word needed). Decided by the server.
     */
    conversation: boolean;
}

/**
 * Single source of truth for a turn: ask() → classify the result → tts().
 * Transports are only responsible for framing/sending the returned pieces.
 */
export async function answer(
    text: string,
    options?: AnswerOptions
): Promise<AnswerResult> {
    if (options?.sessionId) {
        memory.logTurn(options.sessionId, options.user, {
            role: 'user',
            text,
            at: Date.now(),
        });
    }
    const result = await ask(text, options);
    const short = shortTextFor(result);
    const long = longTextFor(result);
    const audio = await tts({
        text: long,
        type: options?.audioType ?? 'audio/L16',
    });
    if (options?.sessionId) {
        memory.logTurn(options.sessionId, options.user, {
            role: 'assistant',
            text: long,
            at: Date.now(),
        });
    }
    return {
        result,
        short,
        text: long,
        audio: Buffer.from(audio),
        // Keep the microphone open for a follow-up when the reply is a
        // question, or while a voice-profile registration is pending: its
        // prompts are not questions but still need the next utterance.
        conversation: expectsFollowUp(
            long,
            !!voiceProfile.getPending(options?.sessionId)
        ),
    };
}
