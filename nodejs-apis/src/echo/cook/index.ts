/**
 * The Echo-Cook skill: one cooking session per device, and the bundle that
 * shows it.
 *
 * Importing this module registers the `cook.*` UI actions (see `actions.ts`);
 * `init.ts` imports it at boot so a tap that arrives before any voice turn is
 * still served.
 */
import { findEchoSettingsByIp } from '../identity';
import {
    CookSession,
    getSession,
    getSessionByEchoIp,
    linkSessionIp,
    sessionCount,
    sessionKey,
} from './session';

import './actions';

/**
 * Session key of the device that spoke from `echoIp`.
 *
 * A voice turn only knows the socket address; sessions are keyed by the MAC,
 * which is what the touch UI carries. Memory first: a live session already
 * knows its address, so a spoken turn costs a Map lookup. The settings document
 * is read only the first time a device speaks (or after a restart), and its
 * answer is memoized in the session index.
 */
export async function resolveSessionKey(
    echoIp?: string
): Promise<string | undefined> {
    const ip = String(echoIp ?? '').trim();
    if (!ip) return undefined;

    const linked = getSessionByEchoIp(ip);
    if (linked) return linked.key;

    const doc = await findEchoSettingsByIp(ip).catch(() => null);
    const key = sessionKey(doc?.mac ?? ip);
    if (key) linkSessionIp(key, ip);
    return key || undefined;
}

/** The live session of the device that spoke from `echoIp`, if any. */
export async function sessionForEcho(
    echoIp?: string
): Promise<CookSession | undefined> {
    // Called for every utterance (the `cooking` skill context): with no session
    // anywhere there is nothing to find, and no reason to touch the settings
    // store. Once a dish is cooking the ip index answers from memory.
    if (sessionCount() === 0) {
        return undefined;
    }
    return getSession(await resolveSessionKey(echoIp));
}

export * from './publish';
export * from './session';