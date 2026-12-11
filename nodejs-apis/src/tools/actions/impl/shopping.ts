/**
 * Tier-1 shopping actions (no LLM): they only append the raw utterance to the
 * list. The background restructurer turns the raw requests into structured
 * items a few seconds later (see `skills/shopping/restructure.ts`), so a voice command
 * answers immediately.
 */
import { Tools } from '../../../types';
import { setPending } from '../../../ai/pending';
import { compareTwoStrings } from '../../../ai/nlu/utils';
import { setUndo } from '../../../ai/undo';
import {
    findItemByName,
    formatQuantity,
    sanitizeRequestText,
} from '../../../skills/shopping/items.logic';
import {
    addRequests,
    clearItems,
    getActiveList,
    replaceItems,
    setItemStatus,
} from '../../../skills/shopping/list';
import {
    restructureDelayMs,
    scheduleRestructure,
    shoppingEnabled,
} from '../../../skills/shopping/restructure';
import { t } from '../langs';

interface ShoppingRequest {
    freeText?: string;
    slots?: { text?: string };
    user?: string;
    sessionId?: string;
}

/** "ajoute du lait à ma liste de courses" → "lait". */
function requestedText(req: ShoppingRequest): string {
    return sanitizeRequestText(req?.slots?.text ?? req?.freeText ?? '');
}

/**
 * How close a list line must be to be worth *offering*. The same tolerance
 * `ai/pending.ts#cleanAnswer` uses to read the answer back, so a suggestion is
 * never one the answer path would refuse.
 */
const SUGGEST_THRESHOLD = 0.4;

/**
 * The name of the list line closest to a spoken one — `undefined` when nothing is
 * close enough to propose. Only lines **still to buy**: offering one already in
 * the basket would be proposing to check a box that is checked.
 */
function closestItem(
    items: { name: string; status: string }[],
    needle: string
): string | undefined {
    let best: string | undefined;
    let bestScore = 0;
    for (const item of items) {
        if (item.status !== 'todo') continue;
        const score = compareTwoStrings(item.name, needle);
        if (score > bestScore) {
            bestScore = score;
            best = item.name;
        }
    }
    return bestScore >= SUGGEST_THRESHOLD ? best : undefined;
}

const SPOKEN_MAX_ITEMS = 10;

export const tools: Tools = {
    addShoppingItem: {
        exec: async (req: ShoppingRequest) => {
            if (!shoppingEnabled()) return false;

            const text = requestedText(req);
            if (!text) return false;

            await addRequests([text], 'voice', req?.user);
            // Coalesces a burst of additions into one structuring run.
            scheduleRestructure();

            return t('shopping.added', {
                seconds: Math.round(restructureDelayMs() / 1000),
            });
        },
    },
    askShoppingList: {
        exec: async () => {
            if (!shoppingEnabled()) return false;

            const list = await getActiveList();
            const pending = (list.raw ?? []).filter((r) => !r.processed);
            const items = (list.items ?? []).filter((i) => i.status === 'todo');

            if (!items.length) {
                return pending.length
                    ? t('shopping.pending')
                    : t('shopping.empty');
            }

            const spoken = items
                .slice(0, SPOKEN_MAX_ITEMS)
                .map((i) => {
                    const q = formatQuantity(i);
                    return q ? `${i.name} (${q})` : i.name;
                })
                .join(', ');

            const rest = items.length - SPOKEN_MAX_ITEMS;
            return rest > 0
                ? t('shopping.listMore', { items: spoken, count: rest })
                : t('shopping.list', { items: spoken });
        },
    },
    /**
     * "coche le lait" — the elliptical command of the shopping context. The name
     * comes from the `text` slot (explicit, or filled from the focus so "coche"
     * alone targets the item the list is about).
     */
    takeShoppingItem: {
        exec: async (req: ShoppingRequest) => {
            if (!shoppingEnabled()) return false;

            const name = requestedText(req);
            if (!name) return false;

            const list = await getActiveList();
            const item = findItemByName(list.items ?? [], name);
            if (!item) {
                // "je ne trouve pas « X »" is not a dead end: the list is in hand,
                // so the closest line is **offered** as a closed question — "oui"
                // takes it (`ai/pending.ts`: one candidate → an agreement picks it).
                // The tolerance matches the one `cleanAnswer` uses to read the
                // answer back, so an offer is never one the answer path refuses.
                const candidate = closestItem(list.items ?? [], name);
                if (!candidate) return t('shopping.itemNotFound', { name });

                setPending(
                    { user: req.user, sessionId: req.sessionId },
                    {
                        slot: 'text',
                        intent: 'takeShoppingItem',
                        slots: { ...(req.slots ?? {}) },
                        freeText: req.freeText,
                        options: [candidate],
                        reason: 'no item matches',
                    }
                );
                return t('candidate.confirm', { name: candidate });
            }

            await setItemStatus(item.id, 'taken');
            // Optimistic + reversible: "non, pas ça" puts it back.
            setUndo(
                { user: req.user, sessionId: req.sessionId },
                {
                    label: item.name,
                    reply: t('shopping.untaken', { name: item.name }),
                    run: async () => {
                        await setItemStatus(item.id, 'todo');
                    },
                }
            );
            return t('shopping.taken', { name: item.name });
        },
    },
    /** "vide" / "efface" — empty the list (without archiving it). */
    clearList: {
        exec: async (req: ShoppingRequest) => {
            if (!shoppingEnabled()) return false;
            const before = (await getActiveList()).items ?? [];
            const cleared = await clearItems();
            if (!cleared) return t('shopping.empty');
            // The whole list is restorable, item by item.
            setUndo(
                { user: req.user, sessionId: req.sessionId },
                {
                    label: `${cleared} items`,
                    reply: t('shopping.restored', { count: cleared }),
                    run: async () => {
                        await replaceItems(before);
                    },
                }
            );
            return t('shopping.cleared', { count: cleared });
        },
    },
};

export default tools;
