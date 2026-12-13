/**
 * Context `devices`
 *
 * Active while the conversation is about devices. It ships **no scoped intent of
 * its own**: the carry-over ("et le salon aussi") is a single frame in `flow.ts`
 * (`continuationTarget` + `carryOverCandidates`), shared by every workspace. It
 * used to be a `repeatLast` intent declared here, copied per workspace — which
 * is why the phrase worked for devices and silently failed for the shopping
 * list.
 *
 * Pure: it only reads the focus handed in with the turn.
 */
import { SkillContext } from '../../types';

export const devicesContext: SkillContext = {
    name: 'devices',
    workspace: 'devices',
    resolve: (turn) =>
        turn?.focus?.workspace === 'devices'
            ? { active: true, workspace: 'devices' }
            : { active: false },
};

export default devicesContext;
