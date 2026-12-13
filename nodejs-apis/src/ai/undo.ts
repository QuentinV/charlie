/**
 * The one-turn undo: the last reversible action, and how to take it back.
 *
 * Acting on the best hypothesis and being able to reverse it is what makes an
 * imperfect guess cheap: the assistant does the thing, says what it did, and
 * "non, pas ça" takes it back — no need to understand the sentence perfectly
 * the first time. It is the complement of the focus: the focus makes an
 * elliptical command resolvable, the undo makes a wrong resolution harmless.
 *
 * In memory, per scope (user if known, else session), short-lived: undoing
 * something done two minutes ago is a different intention from "je me suis
 * trompé".
 */
import { MemoryScope } from './memory.types';

export interface UndoRecord {
    /** What was done, for logging. */
    label: string;
    /** What the assistant says when it takes it back. */
    reply: string;
    /** Reverse the effect. */
    run: () => Promise<void>;
    at: number;
}

/** How long an action stays undoable. */
const UNDO_TTL_MS = 120_000;

const undos = new Map<string, UndoRecord>();

function keyOf(scope: MemoryScope): string | undefined {
    return scope?.user ?? scope?.sessionId;
}

/** Remember how to undo the action that just ran (replaces the previous one). */
export function setUndo(
    scope: MemoryScope,
    record: Omit<UndoRecord, 'at'>
): void {
    const key = keyOf(scope);
    if (!key) return;
    undos.set(key, { ...record, at: Date.now() });
}

/**
 * Consume the pending undo, or undefined. It can only be used once (a second
 * "non" must not replay the reversal), and a stale one is dropped.
 */
export function takeUndo(scope: MemoryScope): UndoRecord | undefined {
    const key = keyOf(scope);
    if (!key) return undefined;
    const found = undos.get(key);
    if (!found) return undefined;
    undos.delete(key);
    if (Date.now() - found.at > UNDO_TTL_MS) return undefined;
    return found;
}

/** Forget everything (tests: the registry is module state). */
export function resetUndoForTest(): void {
    undos.clear();
}
