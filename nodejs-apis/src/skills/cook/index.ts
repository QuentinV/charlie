/**
 * The cooking skill.
 *
 * Three pieces live here:
 *
 *   * `cookApis`   — the REST surface (`skills/cook/api.ts`);
 *   * `steps`      — the pure helpers the template and the voice tools share
 *                    (`skills/cook/steps.ts`);
 *   * `cookingContext` — the NLU context that makes "j'ai ajouté les oignons"
 *                    mean "advance the recipe" *only while a dish is in
 *                    progress*, and gives the LLM the same recipe.
 *
 * The session itself lives in `echo/cook/session.ts` (per device, in memory);
 * this module is the skill's registration, not its storage.
 */
import { renderSessionContext, sessionForEcho } from '../../echo/cook';
import { SkillContext } from '../../types';

/**
 * Context `cooking` of `ai/nlu/intents.yml`.
 *
 * Active as soon as the device that is speaking has a cooking session. It adds
 * the progress/next/finish intents to the router and tells the model which
 * recipe, step and ingredients the question is about — the only way to answer
 * "combien de temps on cuit les oignons ?", which is not an intent.
 */
export const cookingContext: SkillContext = {
    name: 'cooking',
    resolve: async (turn) => {
        const session = await sessionForEcho(turn?.echoIp);
        if (!session) {
            return { active: false };
        }
        return { active: true, prompt: renderSessionContext(session) };
    },
};

export { default as cookApis } from './api';
export * from './steps';