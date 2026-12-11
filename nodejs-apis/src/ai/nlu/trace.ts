/**
 * Context tracing — the human-readable side of the conversation state.
 *
 * The pipeline takes several decisions per turn (is a question pending? which
 * workspace is in the foreground, and where did it come from? which stage
 * resolved the turn? what did the router think?) and **none of them is visible**
 * in the transcript. This module turns them into one compact line per turn, plus
 * the detail behind `NLU_TRACE=1`.
 *
 * Pure: every function is a formatter, so a trace can be unit-tested and the
 * pipeline stays free of string assembly.
 */
import { ConversationContext } from '../memory.types';
import { RouterVerdict } from './router';

/** Is the detailed trace on? `NLU_TRACE=1` (or `true` / `on`) enables it. */
export function traceEnabled(): boolean {
    const raw = String(process.env.NLU_TRACE ?? '')
        .trim()
        .toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'on';
}

/** Compact view of the focus: `ws=shopping lastIntent=addShoppingItem lastSlots=text`. */
export function describeFocus(
    focus?: Partial<ConversationContext> | null
): string {
    if (!focus) return '-';
    const parts: string[] = [];
    if (focus.workspace) parts.push(`ws=${focus.workspace}`);
    if (focus.screen) parts.push(`screen=${focus.screen}`);
    if (focus.room) parts.push(`room=${focus.room}`);
    if (focus.lastIntent) parts.push(`lastIntent=${focus.lastIntent}`);
    const slots = Object.keys(focus.lastSlots ?? {});
    if (slots.length) parts.push(`lastSlots=${slots.join(',')}`);
    if (focus.activeDeviceName) parts.push(`device=${focus.activeDeviceName}`);
    return parts.length ? parts.join(' ') : '-';
}

/**
 * Compact view of the active contexts: `[shopping] ctxWs=shopping focus={text}`.
 *
 * `ctxWs` is the workspace the *contexts* claimed, which is not necessarily the
 * one the turn is in: `ctxWs=- (focus ws=recipes)` says "the conversation is
 * about recipes, and no context answers for that workspace" — the state that
 * made a real log unreadable, where a bare `ws=-` looked like "no workspace".
 */
export function describeContexts(
    names?: string[],
    workspace?: string,
    focus?: Record<string, string>,
    focusWorkspace?: string
): string {
    const active = `[${(names ?? []).join(',')}]`;
    const keys = Object.keys(focus ?? {});
    return [
        active,
        describeWorkspaces(workspace, focusWorkspace),
        ...(keys.length ? [`focus={${keys.join(',')}}`] : []),
    ].join(' ');
}

/** `ctxWs=shopping`, or `ctxWs=- (focus ws=recipes)` when they disagree. */
export function describeWorkspaces(
    contextWorkspace?: string | null,
    focusWorkspace?: string | null
): string {
    if (contextWorkspace) return `ctxWs=${contextWorkspace}`;
    return focusWorkspace ? `ctxWs=- (focus ws=${focusWorkspace})` : 'ctxWs=-';
}

/**
 * Compact view of the router's verdict — **including the refusal and its
 * reason**, which is the whole point: "it did not fire" is not a trace.
 *
 * `'reason' in verdict` rather than `verdict.accepted`: the project compiles
 * without `strictNullChecks`, where a boolean discriminant is not narrowed.
 */
export function describeRouterVerdict(verdict?: RouterVerdict | null): string {
    if (!verdict) return '-';
    const scores =
        verdict.score !== undefined
            ? ` ${verdict.score.toFixed(2)}/${(verdict.margin ?? 0).toFixed(2)}`
            : '';
    if ('reason' in verdict) {
        const who = verdict.workspace ? `:${verdict.workspace}` : '';
        return `refus(${verdict.reason}${who}${scores})`;
    }
    return `${verdict.workspace}${scores}`;
}

/** What the classifier matched, and how well (opt-in in `findIntent`). */
export interface TurnMatch {
    trigger?: string;
    score?: number;
}

/** The one line every turn writes: what was said, and how the context resolved. */
export function describeTurn(params: {
    text: string;
    /** Which stage resolved the turn: pending, intent, carry-over, router, none. */
    via: string;
    /** Intent finally chosen, when there is one. */
    intent?: string;
    contexts?: string[];
    /** Foreground workspace the resolution used (the contexts' own). */
    workspace?: string;
    /** Workspace the turn is *logically* in (the focus, screen included). */
    focusWorkspace?: string;
    /** The focus the turn started from. */
    focus?: Partial<ConversationContext> | null;
    /** The trigger that won and its score — a fuzzy win is how a phrasing nobody
     * declared silently becomes data. Absent when nothing asked for it. */
    match?: TurnMatch | null;
    /** What the workspace router decided. */
    router?: RouterVerdict | null;
}): string {
    return [
        `"${params.text}"`,
        `via=${params.via}`,
        `intent=${params.intent ?? '-'}`,
        `contexts=[${(params.contexts ?? []).join(',')}]`,
        describeWorkspaces(params.workspace, params.focusWorkspace),
        ...(params.match?.trigger
            ? [
                  `match=<${params.match.trigger}> ${(
                      params.match.score ?? 1
                  ).toFixed(2)}`,
              ]
            : []),
        `focus(${describeFocus(params.focus)})`,
        `router=${describeRouterVerdict(params.router)}`,
    ].join(' | ');
}
