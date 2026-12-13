/**
 * Context `recipes`
 *
 * Active as soon as the conversation is about recipes: a previous search set the
 * focus workspace (see `WORKSPACE_BY_INTENT`). The elliptical follow-ups then
 * become matchable — "sauvegarde la", "ajoute la" — and it publishes the recipe
 * they leave out.
 *
 * The published entity is the **search query**, and that is enough: the candidate
 * the voice announced is reproducible from it (the same rating ranking, index 0),
 * so nothing has to be remembered in a state the end of the turn would overwrite
 * (the pipeline writes the focus *after* the action ran — see
 * `skills/recipes/index.ts#importRecipe`).
 *
 * Pure and cheap by construction: it reads the focus handed in with the turn,
 * never the memory map or the database.
 */
import { SkillContext } from '../../types';

export const recipesContext: SkillContext = {
    name: 'recipes',
    workspace: 'recipes',
    resolve: (turn) => {
        if (turn?.focus?.workspace !== 'recipes') {
            return { active: false };
        }
        const recipe = turn.focus.lastSlots?.text;
        return {
            active: true,
            workspace: 'recipes',
            ...(recipe ? { focus: { recipe } } : {}),
        };
    },
};

export default recipesContext;