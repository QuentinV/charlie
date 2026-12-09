/**
 * The router's state window — the small, volatile tail of the prompt.
 *
 * A turn is answered by one FunctionGemma-270M call, so the prompt has two
 * halves with very different costs:
 *
 *   * the **static prefix** (`ROUTER_INSTRUCTIONS` + the tool declarations
 *     rendered by the model's template). It never changes, so llama.cpp reuses
 *     its KV cache: it is paid once, at boot (`warmRouter()`).
 *   * this **window**. It changes on every turn, so it is the only part the
 *     model actually prefills — which is why it is capped and flat (no nested
 *     structure, one line per fact) and why the whole recipe never goes in
 *     here: that is the fallback LLM's job (`ask_llm`).
 *
 * On a 2-core CPU every 100 prefilled tokens is roughly 0.8 s, so the budgets
 * below are a latency decision, not a style one.
 *
 * Everything here is pure and unit-tested (`window.test.ts`).
 */
import { MemoryView } from '../memory.types';
import { shortDuration } from '../../skills/cook/steps';
import { ROUTER_INSTRUCTIONS } from './schema';

/** Device classes the wording depends on (a screen or not). */
export type RouterDeviceKind = 'echo-cook' | 'speaker';

/** Conversation modes: cooking a recipe, or browsing/searching for one. */
export type RouterWindowMode = 'cooking' | 'browsing';

/** The cooking step on screen, as the window shows it. */
export interface RouterWindowStep {
    /** 0-based index of the step being shown. */
    index: number;
    total: number;
    current?: string;
    next?: string;
}

export interface RouterWindowInput {
    device: RouterDeviceKind;
    mode: RouterWindowMode;
    /** Live cooking step (only set in `cooking` mode). */
    step?: RouterWindowStep;
    /** Live timers, newest last. */
    timers?: { label?: string; ms: number }[];
    /** One-line memory hint (`memoryHintFrom`). */
    memoryHint?: string;
}

/** Caps: the window is the only prefilled part of the prompt. */
const MAX_STEP_CHARS = 200;
const MAX_TIMERS = 3;
const MAX_MEMORY_CHARS = 140;
const MAX_FACTS = 1;
const MAX_PREFERENCES = 3;

/** One line, no control character, bounded. */
export function oneLine(value: unknown, max: number): string {
    const clean = String(value ?? '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return clean.length <= max ? clean : `${clean.slice(0, max - 3)}...`;
}

/**
 * The state block of one turn (everything the model needs that is *not* the
 * utterance itself).
 *
 * Shape is fixed: a missing line is absent, never empty — the model reads a
 * short block better than a template with holes in it.
 */
export function renderStateWindow(input: RouterWindowInput): string {
    const device = input?.device === 'echo-cook' ? 'echo-cook' : 'speaker';
    const mode = input?.mode === 'cooking' ? 'cooking' : 'browsing';
    const step = mode === 'cooking' ? input?.step : undefined;
    // "STEP: 3/7" is 1-based for the reader; `index` is 0-based.
    const position = step ? ` ETAPE=${step.index + 1}/${step.total}` : '';

    const lines: string[] = [`[APPAREIL=${device} MODE=${mode}${position}]`];

    if (step?.current) {
        lines.push(`COURANTE: ${oneLine(step.current, MAX_STEP_CHARS)}`);
    }
    if (step?.next) {
        lines.push(`SUIVANTE: ${oneLine(step.next, MAX_STEP_CHARS)}`);
    }

    const timers = (input?.timers ?? [])
        .slice(-MAX_TIMERS)
        .map((timer) =>
            timer?.label
                ? `${oneLine(timer.label, 40)} ${shortDuration(timer.ms)}`
                : shortDuration(timer.ms)
        )
        .filter(Boolean);
    if (timers.length) {
        lines.push(`MINUTEURS: ${timers.join(', ')}`);
    }

    const memory = oneLine(input?.memoryHint, MAX_MEMORY_CHARS);
    if (memory) {
        lines.push(`MEMOIRE: ${memory}`);
    }

    return lines.join('\n');
}

/**
 * The full user message: the window, then what the person said.
 *
 * The utterance goes **last** on purpose — it is the only token run that is
 * always new, so it is the only one the prompt cache can never serve.
 */
export function renderUserTurn(input: RouterWindowInput, utterance: string): string {
    return `${renderStateWindow(input)}\nUTILISATEUR: ${oneLine(utterance, 320)}`;
}

/**
 * One-line memory hint for the window.
 *
 * This is the piece that makes the memory useful to *every* turn instead of
 * only to the fallback LLM (which still gets the full `renderMemory()` block):
 * the last device the person used ("éteins-la"), their learned preferences
 * ("un plat végétarien" → the empty slot they expect to be filled) and at most
 * one durable fact. Everything is truncated because the window is prefilled.
 */
export function memoryHintFrom(view?: MemoryView): string | undefined {
    if (!view) return undefined;
    const parts: string[] = [];

    const device = oneLine(view.context?.activeDeviceName, 60);
    if (device) parts.push(`dernier=${device}`);

    const preferences = Object.entries(view.profile?.preferences ?? {})
        .slice(0, MAX_PREFERENCES)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(', ');
    if (preferences) parts.push(`pref=${oneLine(preferences, 60)}`);

    const facts = (view.profile?.facts ?? [])
        .slice(0, MAX_FACTS)
        .map((fact) => oneLine(fact, 60))
        .filter(Boolean);
    if (facts.length) parts.push(`info=${facts.join(' / ')}`);

    return parts.length ? parts.join('; ') : undefined;
}

/**
 * The static half of the prompt. Exported so the boot warm-up can prefill it
 * *before* anyone speaks: a cold 8 s prefill is not something a voice turn can
 * afford (`warmRouter()` in `router.ts`).
 */
export function routerPrefix(): string {
    return ROUTER_INSTRUCTIONS;
}