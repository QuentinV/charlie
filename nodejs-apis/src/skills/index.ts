/**
 * The household skills.
 *
 * A skill is one folder under `src/skills/<id>/` that owns two things:
 *
 *   * `apis`     — the REST routes merged into `/api` (the `api.ts` table);
 *   * `contexts` — optional conversation contexts it can activate for a turn.
 *
 * A context has a `name` matching a block under `contexts:` in
 * `resolveSkillContexts()` is what the turn pipeline
 * asks, once, before classifying an utterance: the names enable the scoped
 * intents (`findIntent(text, { contexts })`) and the prompts are appended to the
 * LLM's system prompt. Adding a skill's vocabulary is therefore a data change in
 * `intents.yml` plus a provider here — never a change to the router.
 */
import { RestApis, Skill, SkillTurn } from '../types';
import { cookingContext } from './cook';
import cookApis from './cook/api';
import { devicesContext } from './devices/context';
import recipes from './recipes/api';
import { recipesContext } from './recipes/context';
import shopping from './shopping/api';
import { shoppingContext } from './shopping/context';
import timers from './timers/api';
import { ResolvedSkillContexts, resolveContextsOf } from './contexts';

/** Registry order is the order contexts and prompts are resolved in. */
const skills: Skill[] = [
    { id: 'cook', apis: cookApis, contexts: [cookingContext] },
    { id: 'devices', contexts: [devicesContext] },
    { id: 'recipes', apis: recipes, contexts: [recipesContext] },
    { id: 'shopping', apis: shopping, contexts: [shoppingContext] },
    { id: 'timers', apis: timers },
];

/** Every skill's routes, as one table (unchanged shape for `restapi-setup`). */
export const apis: RestApis = Object.assign(
    {},
    ...skills.map((skill) => skill.apis ?? {})
);

/** Contexts of the shipped skills for one turn. */
export function resolveSkillContexts(
    turn: SkillTurn = {}
): Promise<ResolvedSkillContexts> {
    return resolveContextsOf(skills, turn);
}

export * from './contexts';