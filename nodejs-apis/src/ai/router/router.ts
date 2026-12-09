/**
 * The router: one call, one decision.
 *
 * This is the tier that replaces `ai/nlu` and the agentic tool loop. It builds
 * the small state window (`window.ts`), asks the fine-tuned FunctionGemma model
 * for its tool calls, checks each one (`guards.ts`) and hands the survivors to
 * the executors that already exist (`dispatch.ts`).
 *
 * Three properties it must keep, whatever happens:
 *
 *   * **the prompt prefix never changes** — instructions and tool declarations
 *     are byte-identical on every request, so llama.cpp serves them from its KV
 *     cache and a turn only prefills the window;
 *   * **a refusal is a fall-through, not a failure** — an unparsable answer, an
 *     unknown tool or a tripped guard leaves the turn to the caller (the old
 *     NLU during the transition, the LLM if `flow.agentic.enabled`), so a 270M
 *     mistake can never make the house worse than it is today;
 *   * **`ask_llm` is the only prose path** — the router itself never writes a
 *     sentence the user hears: every spoken answer comes from the action that
 *     ran (`t()` templates), and the deep-thinking fallback stays in
 *     `ai/llm.ts#chat` with its own tool loop.
 */
import 'dotenv/config';
import { SkillTurn } from '../../types';
import { settings } from '../../manager/services/settings';
import { log } from '../../manager/services/activities';
import { resolveSkillContexts } from '../../skills';
import { sessionForEcho } from '../../echo/cook';
import { findEchoSettingsByIp } from '../../echo/identity';
import { listTimers } from '../../skills/timers/service';
import * as memory from '../memory';
import { req } from '../llm';
import { ParsedCall, parseFunctionCalls } from './parse';
import { GuardRejection, GuardSession, guardCalls } from './guards';
import { dispatchCall, DispatchContext } from './dispatch';
import { routerTools } from './schema';
import {
    RouterDeviceKind,
    RouterWindowInput,
    RouterWindowStep,
    memoryHintFrom,
    renderUserTurn,
    routerPrefix,
} from './window';

/**
 * Model id served by the LLM router (`LLM_ROUTER_MODEL`) — the folder name under
 * `llm/models/` (`functiongemma-270m`), loaded on demand like the others.
 */
const ROUTER_MODEL = process.env.LLM_ROUTER_MODEL ?? 'functiongemma-270m';

/**
 * Output budget. A decision is ~10-15 tokens; the ceiling only exists so a model
 * that answers prose instead of a call cannot ramble on a 2-core CPU (measured:
 * 96 tokens of junk costs ~1.4 s, the same turn with a call is ~350 ms).
 */
const MAX_OUTPUT_TOKENS = 96;

/**
 * Stop after the first call.
 *
 * FunctionGemma does not end its turn after a function call: the template leaves
 * the model waiting for a `<start_function_response>`, so left alone it emits the
 * same call again (and again) until the token budget runs out. Measured on the
 * stock model: 1666 ms and 15 duplicate `none{}` calls per turn without this,
 * 406 ms and one call with it.
 *
 * The price is that a turn cannot carry two intents yet. That comes back when the
 * fine-tune has learned to close its turn with `<end_of_turn>`: swap this constant
 * for that token and the two multi-intent cases of `matrix.ts` (marked `pending`)
 * become measurable.
 */
const STOP_AFTER_CALL = ['<end_function_call>'];

/** Router model id, or `undefined` to keep the LLM transport single-model. */
export function routerModel(): string | undefined {
    return ROUTER_MODEL;
}

/** `off` until an operator turns it on: the router is not the default yet. */
export type RouterMode = 'off' | 'shadow' | 'active';

export function routerMode(): RouterMode {
    const mode = String(settings?.router?.mode ?? '').toLowerCase();
    if (mode === 'active' || mode === 'shadow') return mode;
    return 'off';
}

export function routerEnabled(): boolean {
    return settings?.router?.enabled === true;
}

/**
 * Prefill the static prefix at boot.
 *
 * Router mode loads a model on demand, so the *first* request pays the model
 * load — and on a 2-core CPU it also pays the tool declarations, which is the
 * expensive part of this tier. One throwaway request with a real window takes
 * both costs off the first spoken turn.
 */
export async function warmRouter(): Promise<void> {
    try {
        await req({
            messages: [
                { role: 'system', content: routerPrefix() },
                {
                    role: 'user',
                    content: renderUserTurn(
                        { device: 'speaker', mode: 'browsing' },
                        'bonjour'
                    ),
                },
            ],
            tools: routerTools(),
            model: ROUTER_MODEL,
            temperature: 0,
            max_tokens: 1,
        });
        await log('router', `prompt prefix warmed for ${ROUTER_MODEL}`);
    } catch (e: any) {
        await log('router', 'warmup failed', {
            data: { error: JSON.stringify(e?.message ?? e) },
        });
    }
}

/**
 * Device class for the window, from what the firmware reported.
 *
 * The ESP32-P4 10.1" is the cooking device (`echo-cook`, `echo-devices/
 * changelog.json`); anything else is a speaker. Only the *wording* depends on
 * it — never a capability.
 */
export function deviceKindOf(deviceType?: string): RouterDeviceKind {
    return String(deviceType ?? '').toLowerCase().includes('cook')
        ? 'echo-cook'
        : 'speaker';
}

/** What a turn gives the router. */
export interface RouterTurnInput extends SkillTurn {
    /** What the person said. */
    text: string;
}

export interface RouterTurnResult {
    /** Accepted calls, in emitted order (already coerced and guarded). */
    calls: ParsedCall[];
    /** What each handled call answered, in the same order. */
    results: (string | boolean | null)[];
    /** Calls the guards refused, with the reason (logged, never executed). */
    rejected: GuardRejection[];
    /** Calls the parser could not read (truncated or malformed). */
    dropped: number;
    /** Set when the answer asked for the deep-thinking fallback. */
    delegate?: { reason: string; summary: string };
    /** True when the model answered `none` (not a command). */
    none: boolean;
    /** The window + utterance actually sent (kept for the log and the tests). */
    window: string;
    /** Raw answer of the model. */
    raw: string;
    latencyMs: number;
    /** Prompt tokens the router served from its KV cache (0 on a cold cache). */
    cachedTokens: number;
}

/** The cooking step as the window shows it, from the live session. */
function stepOf(session: any): RouterWindowStep | undefined {
    const steps: string[] = session?.steps ?? [];
    if (!steps.length) return undefined;
    const index = Math.max(0, Math.min(session.stepIndex ?? 0, steps.length - 1));
    return {
        index,
        total: steps.length,
        current: steps[index],
        next: steps[index + 1],
    };
}

/**
 * Assemble the window of one turn.
 *
 * Everything here is a read of live state (the device's cooking session, the
 * timers of the house, the speaker's memory) — the window is never cached
 * between turns, because what makes it useful is that it is current.
 */
async function windowOf(turn: RouterTurnInput): Promise<RouterWindowInput> {
    const session = await sessionForEcho(turn?.echoIp).catch(() => undefined);
    const settingsDoc = turn?.echoIp
        ? await findEchoSettingsByIp(turn.echoIp).catch(() => null)
        : null;

    // The memory hint is what lets an empty slot mean "use what you know":
    // "éteins-la" carries no device name, and the last one is in the window.
    const view = await memory
        .getMemory({ user: turn?.user, sessionId: turn?.sessionId })
        .catch(() => undefined);

    const timers = listTimers()
        .slice(-3)
        .map((timer) => ({ label: timer.label, ms: timer.remainingMs }));

    return {
        device: deviceKindOf(
            settingsDoc?.deviceType ?? settingsDoc?.versions?.type
        ),
        mode: session ? 'cooking' : 'browsing',
        step: stepOf(session),
        timers,
        memoryHint: memoryHintFrom(view as any),
    };
}

/** What the router decided, with the numbers needed to judge a model. */
export interface RouterDecision {
    /** Accepted calls, in emitted order (coerced and guarded). */
    calls: ParsedCall[];
    /** Calls the guards refused, with the reason. */
    rejected: GuardRejection[];
    /** Calls the parser could not read (truncated or malformed). */
    dropped: number;
    /** Raw answer of the model. */
    raw: string;
    /** The prompt actually sent (window + utterance). */
    prompt: string;
    /** Wall time of the whole decision, model call included. */
    latencyMs: number;
    /** Prompt tokens served from the KV cache (0 on a cold cache). */
    cachedTokens: number;
    promptTokens: number;
    predictedTokens: number;
    /** Set when the model could not be reached at all. */
    error?: string;
}

export interface RouterDecisionRequest {
    /** What the person said. */
    text: string;
    /** The window to send (`window.ts`; canned by the probe). */
    window: RouterWindowInput;
    /** Live cooking session, when there is one (the guards need it). */
    session?: GuardSession;
}

/**
 * Ask the model and check its answer — **without executing anything**.
 *
 * This is the whole tier minus the effects: the prompt is rendered by the same
 * `window.ts`, the answer parsed by the same `parse.ts` and checked by the same
 * `guards.ts` as a live turn, so the probe (`probe.ts`) can measure the model on
 * canned windows without a database, a socket or a single device command.
 *
 * It never throws: an unreachable router comes back with `error` set and no
 * call, which is exactly how a live turn sees it.
 */
export async function decide(
    request: RouterDecisionRequest
): Promise<RouterDecision> {
    const startedAt = Date.now();
    const text = String(request?.text ?? '').trim();
    const prompt = renderUserTurn(request.window, text);

    const decision: RouterDecision = {
        calls: [],
        rejected: [],
        dropped: 0,
        raw: '',
        prompt,
        latencyMs: 0,
        cachedTokens: 0,
        promptTokens: 0,
        predictedTokens: 0,
    };

    let answer;
    try {
        answer = await req({
            messages: [
                { role: 'system', content: routerPrefix() },
                { role: 'user', content: prompt },
            ],
            tools: routerTools(),
            model: ROUTER_MODEL,
            // A decision is an observation: greedy, and bounded.
            temperature: 0,
            max_tokens: MAX_OUTPUT_TOKENS,
            stop: STOP_AFTER_CALL,
        });
    } catch (e: any) {
        decision.latencyMs = Date.now() - startedAt;
        decision.error = String(e?.message ?? e);
        return decision;
    }

    decision.raw = String(answer?.choices?.[0]?.message?.content ?? '');
    decision.cachedTokens =
        Number(answer?.usage?.prompt_tokens_details?.cached_tokens) || 0;
    decision.promptTokens = Number(answer?.usage?.prompt_tokens) || 0;
    decision.predictedTokens = Number(answer?.usage?.completion_tokens) || 0;

    const parsed = parseFunctionCalls(decision.raw);
    decision.dropped = parsed.dropped;

    const guarded = guardCalls(parsed.calls, {
        text,
        session: request.session,
    });
    decision.calls = guarded.accepted;
    decision.rejected = guarded.rejected;
    decision.latencyMs = Date.now() - startedAt;

    return decision;
}

/**
 * Route one utterance: live state → `decide()` → dispatch.
 *
 * The decision half lives in `decide()`, so the probe can measure the model
 * without a database; this half is only the effects (the window read, the calls
 * executed, the activity log).
 *
 * Never throws for a model problem: an unreachable router comes back with no
 * call, which the caller treats exactly like "I did not understand" and hands to
 * its fallback.
 */
export async function routeTurn(turn: RouterTurnInput): Promise<RouterTurnResult> {
    const startedAt = Date.now();
    const text = String(turn?.text ?? '').trim();

    // The window follows what the skills declare (`cooking` is the context that
    // carries a recipe), so it can never describe a state no skill knows about.
    await resolveSkillContexts({
        echoIp: turn?.echoIp,
        user: turn?.user,
        sessionId: turn?.sessionId,
    }).catch(() => ({ names: [], prompts: [] }));

    const window = await windowOf(turn);
    const session = await sessionForEcho(turn?.echoIp).catch(() => undefined);

    const decision = await decide({
        text,
        window,
        session: session
            ? {
                  steps: session.steps,
                  stepIndex: session.stepIndex,
                  ingredients: session.ingredients,
              }
            : undefined,
    });

    const result: RouterTurnResult = {
        calls: decision.calls,
        results: [],
        rejected: decision.rejected,
        dropped: decision.dropped,
        none: false,
        window: decision.prompt,
        raw: decision.raw,
        latencyMs: decision.latencyMs,
        cachedTokens: decision.cachedTokens,
    };

    if (decision.error) {
        await log('router', 'model unreachable', {
            data: { error: JSON.stringify(decision.error) },
        });
        return result;
    }

    const ctx: DispatchContext = {
        text,
        user: turn?.user,
        sessionId: turn?.sessionId,
        echoIp: turn?.echoIp,
        memory: memory.conversationMemory(turn?.sessionId),
    };

    for (const call of result.calls) {
        if (call.name === 'none') {
            result.none = true;
            continue;
        }
        if (call.name === 'ask_llm') {
            // A turn may carry both: "mets un minuteur de 10 minutes et
            // explique-moi la cuisson du riz" runs the timer and hands the
            // question to the 4B.
            result.delegate = {
                reason: String(call.args.reason ?? 'question'),
                summary: String(call.args.summary ?? text),
            };
            continue;
        }
        try {
            const dispatched = await dispatchCall(call, ctx);
            if (dispatched.handled) result.results.push(dispatched.result);
        } catch (e: any) {
            await log('router', `${call.name} failed`, {
                data: { error: JSON.stringify(e?.message ?? e) },
            });
        }
    }

    result.latencyMs = Date.now() - startedAt;
    log('router', 'turn', {
        context: {
            calls: result.calls.map((call) => ({
                name: call.name,
                args: call.args,
            })),
            rejected: result.rejected,
            dropped: result.dropped,
            delegate: result.delegate?.reason,
        },
        data: {
            raw: result.raw,
            window: result.window,
            latencyMs: result.latencyMs,
            cachedTokens: result.cachedTokens,
        },
    });

    return result;
}