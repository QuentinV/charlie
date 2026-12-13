import { resetUndoForTest, setUndo, takeUndo } from './undo';

/**
 * The one-turn undo: what the assistant did, and how "non, pas ça" reverses it.
 */
describe('undo', () => {
    beforeEach(() => resetUndoForTest());

    it('consumes a record once', async () => {
        const run = jest.fn(async () => undefined);
        setUndo({ sessionId: 's1' }, { label: 'lait', reply: 'ok', run });

        const first = takeUndo({ sessionId: 's1' });
        expect(first?.reply).toBe('ok');
        await first?.run();
        expect(run).toHaveBeenCalled();

        // A second "non" must not replay the reversal.
        expect(takeUndo({ sessionId: 's1' })).toBeUndefined();
    });

    it('is per scope', () => {
        setUndo(
            { sessionId: 's1' },
            { label: 'x', reply: 'y', run: async () => undefined }
        );
        expect(takeUndo({ sessionId: 's2' })).toBeUndefined();
        expect(takeUndo({ sessionId: 's1' })).toBeDefined();
    });

    it('forgets a stale record', () => {
        setUndo(
            { sessionId: 's1' },
            { label: 'x', reply: 'y', run: async () => undefined }
        );

        const now = jest
            .spyOn(Date, 'now')
            .mockReturnValue(Date.now() + 300_000);
        expect(takeUndo({ sessionId: 's1' })).toBeUndefined();
        now.mockRestore();
    });

    it('answers nothing when there is no record', () => {
        expect(takeUndo({ sessionId: 's1' })).toBeUndefined();
    });
});
