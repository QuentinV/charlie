/**
 * Context `shopping`
 *
 * Active as soon as the conversation is about the shopping list: a previous
 * shopping turn set the focus workspace (see `WORKSPACE_BY_INTENT`). Its scoped
 * intents then become matchable — the elliptical commands "coche le lait",
 * "vide" — and it publishes the item the list is about, so a bare verb still
 * knows what it targets.
 *
 * Pure and cheap by construction: it reads the focus handed in with the turn,
 * never the memory map or the database.
 */
import { SkillContext } from '../../types';

export const shoppingContext: SkillContext = {
    name: 'shopping',
    workspace: 'shopping',
    resolve: (turn) => {
        if (turn?.focus?.workspace !== 'shopping') {
            return { active: false };
        }
        const item = turn.focus.lastSlots?.text;
        return {
            active: true,
            workspace: 'shopping',
            ...(item ? { focus: { text: item } } : {}),
        };
    },
};

export default shoppingContext;
