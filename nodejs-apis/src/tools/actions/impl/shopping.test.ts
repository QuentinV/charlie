/**
 * The shopping actions that read the list back: "je ne trouve pas X" **offers the
 * closest line** instead of dead-ending — the list is in hand, so the candidate is
 * right there (`ai/pending.ts`, one candidate → a "oui" picks it).
 *
 * Everything heavy is mocked: no Mongo, no restructurer.
 */
jest.mock('../../../ai/pending', () => ({ setPending: jest.fn() }));
jest.mock('../../../ai/undo', () => ({ setUndo: jest.fn() }));
jest.mock('../../../skills/shopping/list', () => ({
    addRequests: jest.fn(),
    clearItems: jest.fn(),
    getActiveList: jest.fn(),
    replaceItems: jest.fn(),
    setItemStatus: jest.fn(),
}));
jest.mock('../../../skills/shopping/restructure', () => ({
    restructureDelayMs: () => 4000,
    scheduleRestructure: jest.fn(),
    shoppingEnabled: () => true,
}));

import { setPending } from '../../../ai/pending';
import { getActiveList, setItemStatus } from '../../../skills/shopping/list';
import tools from './shopping';

const pending = setPending as jest.Mock;
const active = getActiveList as jest.Mock;
const setStatus = setItemStatus as jest.Mock;

const ITEM = (name: string, status = 'todo') => ({
    id: name.toLowerCase(),
    name,
    status,
});

describe('takeShoppingItem — the closest line is offered', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        setStatus.mockResolvedValue(undefined);
    });

    test('proposes the closest line as a closed question', async () => {
        // Two open lines, so `findItemByName` cannot fall back to "the only one
        // left", and "pain de mii" is neither a superset nor a subset of a name.
        active.mockResolvedValue({
            items: [ITEM('Pain de mie'), ITEM('Lait demi-écrémé')],
        });

        const reply = await tools.takeShoppingItem.exec({
            slots: { text: 'pain de mii' },
            sessionId: 's1',
        });

        expect(pending).toHaveBeenCalledWith(
            { user: undefined, sessionId: 's1' },
            expect.objectContaining({
                slot: 'text',
                intent: 'takeShoppingItem',
                options: ['Pain de mie'],
            })
        );
        expect(reply).toContain('Pain de mie');
        // Asking is not doing: nothing was checked.
        expect(setStatus).not.toHaveBeenCalled();
    });

    test('dead-ends only when nothing is close enough', async () => {
        active.mockResolvedValue({
            items: [ITEM('Pain de mie'), ITEM('Lait demi-écrémé')],
        });

        const reply = await tools.takeShoppingItem.exec({
            slots: { text: 'lessive' },
        });

        expect(pending).not.toHaveBeenCalled();
        expect(reply).toContain('lessive');
    });

    test('with nothing left to buy, there is nothing to offer', async () => {
        active.mockResolvedValue({
            items: [ITEM('Pain de mie', 'taken'), ITEM('Riz', 'taken')],
        });

        const reply = await tools.takeShoppingItem.exec({
            slots: { text: 'pain de mii' },
        });

        // A line already in the basket is not a candidate: offering it would be
        // proposing to check a box that is checked.
        expect(pending).not.toHaveBeenCalled();
        expect(reply).toContain('pain de mii');
    });
});