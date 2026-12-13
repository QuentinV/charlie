/**
 * Skill contexts: the extra conversation state a skill can lend to one turn.
 *
 * This module deliberately imports nothing but types: it is called by the turn
 * pipeline before every utterance, and it is the only part of the skill system
 * a test needs without loading every REST table (and the database behind them).
 */
import { Skill, SkillTurn } from '../types';

/** What the active contexts give a turn: intent names, prompt blocks, focus. */
export interface ResolvedSkillContexts {
    /** Names to pass to `findIntent(text, { contexts })`, deduplicated. */
    names: string[];
    /** Blocks for the LLM's system prompt, in registry order. */
    prompts: string[];
    /** Foreground workspace (the first active context that declares one). */
    workspace?: string;
    /** Merged entities of the active contexts, for `fromFocus` slots. */
    focus: Record<string, string>;
}

/**
 * Resolve the contexts of one turn.
 *
 * A provider is called once, and a failing one is skipped (logged) so a broken
 * skill can never stop the assistant from answering. The skill list is a
 * parameter so this can be tested without the real registry.
 */
export async function resolveContextsOf(
    skillList: Skill[],
    turn: SkillTurn = {}
): Promise<ResolvedSkillContexts> {
    const names: string[] = [];
    const prompts: string[] = [];
    const focus: Record<string, string> = {};
    let workspace: string | undefined;

    for (const skill of skillList) {
        for (const context of skill.contexts ?? []) {
            let state;
            try {
                state = await context.resolve(turn);
            } catch (e: any) {
                console.error(
                    `[skills/${skill.id}] context ${context.name} failed:`,
                    e?.message ?? e
                );
                continue;
            }
            if (!state?.active) {
                continue;
            }
            if (!names.includes(context.name)) {
                names.push(context.name);
            }
            if (state.prompt) {
                prompts.push(state.prompt);
            }
            // First active context wins the foreground; later ones only add
            // entities (a camera and a recipe can coexist).
            const ws = state.workspace ?? context.workspace;
            if (ws && !workspace) {
                workspace = ws;
            }
            if (state.focus) {
                Object.assign(focus, state.focus);
            }
        }
    }

    return { names, prompts, workspace, focus };
}