/**
 * A question the assistant asked, waiting for the next utterance to answer it.
 *
 * This is the generalization of the voice-profile pending machine
 * (`ai/voiceProfile.ts#getPending`): the assistant says "plusieurs appareils
 * correspondent, précise la pièce", and the *next* turn is not classified — it
 * is read as the answer, merged into the original intent, and the intent runs.
 *
 * In memory only, keyed like the conversation context (user if known, else
 * session), and short-lived: a clarification that goes unanswered for a minute
 * is forgotten, so a later unrelated sentence is never swallowed by it.
 */
import { MemoryScope } from './memory.types';
import { intentConfigByName } from './nlu/nlu';
import { compareTwoStrings, normalize, normalizeAndSplit } from './nlu/utils';

/** The intent to re-run once the pending slot is filled. */
export interface PendingAnswer {
    name: string;
    freeText?: string;
    slots?: Record<string, string>;
}

/** A pending question. */
export interface PendingSlot {
    /** The slot the answer fills (`room`, `deviceId`…). */
    slot: string;
    /** Intent to run once the slot is filled. */
    intent: string;
    /** Slots already known, merged with the answer. */
    slots?: Record<string, string>;
    /** Free text of the original request, when it had one. */
    freeText?: string;
    /** Candidate values, when the question offered a closed list. */
    options?: string[];
    /** Why the question was asked (logging). */
    reason?: string;
    at: number;
}

/** How long a question stays answerable. */
const PENDING_TTL_MS = 60_000;

const pending = new Map<string, PendingSlot>();

function keyOf(scope: MemoryScope): string | undefined {
    return scope?.user ?? scope?.sessionId;
}

/** Remember a question, replacing any previous one for that scope. */
export function setPending(
    scope: MemoryScope,
    slot: Omit<PendingSlot, 'at'>
): void {
    const key = keyOf(scope);
    if (!key) return;
    pending.set(key, { ...slot, at: Date.now() });
}

/** The question awaiting an answer, or undefined (also when it went stale). */
export function getPending(scope: MemoryScope): PendingSlot | undefined {
    const key = keyOf(scope);
    if (!key) return undefined;
    const found = pending.get(key);
    if (!found) return undefined;
    if (Date.now() - found.at > PENDING_TTL_MS) {
        pending.delete(key);
        return undefined;
    }
    return found;
}

export function clearPending(scope: MemoryScope): void {
    const key = keyOf(scope);
    if (key) pending.delete(key);
}

/**
 * Read an utterance as the answer to the pending question and return the intent
 * to run. The question is consumed either way (asked once).
 *
 * When the question offered candidates, the closest one is used — a spoken
 * "la cuisine" matches the option "Lumière de la cuisine" — with the raw text
 * as a fallback, so a target the list did not name is still a legitimate answer.
 */
export function answer(
    scope: MemoryScope,
    text: string
): PendingAnswer | undefined {
    const found = getPending(scope);
    if (!found) return undefined;
    clearPending(scope);

    const value = cleanAnswer(text, found.options);
    if (!value) return undefined;

    return {
        name: found.intent,
        ...(found.freeText ? { freeText: found.freeText } : {}),
        slots: { ...(found.slots ?? {}), [found.slot]: value },
    };
}

/**
 * Normalise an answer, preferring a candidate the question proposed.
 *
 * A question that offered **one** candidate is a *closed* question — "Tu veux dire
 * « Lampe du bureau » ?" is answered "oui" — so an agreement returns that
 * candidate. The vocabulary is the NLU's own (`confirm` / `deny` triggers), never
 * a second list: a bare "non" cancels, and the question is consumed either way.
 */
function cleanAnswer(text: string, options?: string[]): string | undefined {
    const raw = (text ?? '').trim();
    if (!raw) return undefined;

    if (!options?.length) {
        const words = normalizeAndSplit(raw, true);
        return words.length ? words.join(' ') : raw;
    }

    const folded = normalize(raw);
    if (isIntentTrigger('confirm', folded)) {
        // The best one, which is the one the question named.
        return options[0];
    }
    if (isIntentTrigger('deny', folded)) {
        return undefined;
    }

    const needle = folded;
    let best: string | undefined;
    let bestScore = 0;
    for (const option of options) {
        const optionFolded = normalize(option);
        if (optionFolded === needle) return option;
        if (optionFolded.includes(needle) || needle.includes(optionFolded)) {
            return option;
        }
        const score = compareTwoStrings(optionFolded, needle);
        if (score > bestScore) {
            bestScore = score;
            best = option;
        }
    }
    return bestScore >= 0.4 && best ? best : raw;
}

/** Exact match against an intent's own triggers (the NLU owns that vocabulary). */
function isIntentTrigger(intent: string, folded: string): boolean {
    return (intentConfigByName(intent)?.starts ?? []).some(
        (start) => normalize(start) === folded
    );
}

/** Drop every question (tests: the registry is module state). */
export function resetPendingForTest(): void {
    pending.clear();
}
