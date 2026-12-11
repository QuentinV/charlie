import {
    answer,
    clearPending,
    getPending,
    resetPendingForTest,
    setPending,
} from './pending';

/**
 * The pending question: what the assistant asked, and how the next utterance
 * answers it. This is the machine that finally consumes the "précise la pièce"
 * reply the device actions used to leave hanging.
 */
describe('pending slot', () => {
    beforeEach(() => resetPendingForTest());

    it('stores and reads a question per scope', () => {
        setPending({ sessionId: 's1' }, { slot: 'room', intent: 'setBrightness' });

        expect(getPending({ sessionId: 's1' })?.slot).toBe('room');
        // Another scope is untouched.
        expect(getPending({ sessionId: 's2' })).toBeUndefined();
    });

    it('answers with the utterance and re-runs the intent', () => {
        setPending(
            { sessionId: 's1' },
            { slot: 'room', intent: 'setBrightness', slots: { number: '50' } }
        );

        expect(answer({ sessionId: 's1' }, 'le salon')).toEqual({
            name: 'setBrightness',
            slots: { number: '50', room: 'salon' },
        });
        // Consumed: a question is asked once.
        expect(getPending({ sessionId: 's1' })).toBeUndefined();
    });

    it('prefers the closest option when the question offered a list', () => {
        setPending(
            { sessionId: 's1' },
            {
                slot: 'room',
                intent: 'setVolume',
                options: ['Lumière du salon', 'Lumière de la cuisine'],
            }
        );

        expect(answer({ sessionId: 's1' }, 'la cuisine')?.slots?.room).toBe(
            'Lumière de la cuisine'
        );
    });

    it('keeps the raw answer when no option is close enough', () => {
        setPending(
            { sessionId: 's1' },
            { slot: 'room', intent: 'x', options: ['Lumière du salon'] }
        );

        expect(answer({ sessionId: 's1' }, 'le garage')?.slots?.room).toBe(
            'le garage'
        );
    });

    it('reads a bare "oui" as the candidate a closed question offered', () => {
        // One candidate → the question is closed ("tu veux dire « X » ?"), and the
        // vocabulary that counts as an agreement is the NLU's own `confirm` one.
        setPending(
            { sessionId: 's1' },
            {
                slot: 'deviceName',
                intent: 'setBrightness',
                slots: { number: '50' },
                options: ['Lampe du bureau'],
            }
        );

        expect(answer({ sessionId: 's1' }, 'oui')).toEqual({
            name: 'setBrightness',
            slots: { number: '50', deviceName: 'Lampe du bureau' },
        });
    });

    it('cancels on a refusal, and the question is consumed either way', () => {
        setPending(
            { sessionId: 's1' },
            {
                slot: 'deviceName',
                intent: 'setBrightness',
                options: ['Lampe du bureau'],
            }
        );

        expect(answer({ sessionId: 's1' }, 'non')).toBeUndefined();
        expect(getPending({ sessionId: 's1' })).toBeUndefined();
    });

    it('with no candidate offered, the answer stays plain text', () => {
        // "De quelle recette ?" has no list to confirm: whatever is said is the
        // answer (`tools/actions/impl/recipes.ts`).
        setPending(
            { sessionId: 's1' },
            { slot: 'text', intent: 'addRecipeIngredients' }
        );

        expect(answer({ sessionId: 's1' }, 'lasagnes')?.slots?.text).toBe(
            'lasagnes'
        );
    });

    it('answers nothing when no question is pending', () => {
        expect(answer({ sessionId: 's1' }, 'le salon')).toBeUndefined();
    });

    it('forgets a stale question', () => {
        setPending({ sessionId: 's1' }, { slot: 'room', intent: 'x' });

        const now = jest
            .spyOn(Date, 'now')
            .mockReturnValue(Date.now() + 120_000);
        expect(getPending({ sessionId: 's1' })).toBeUndefined();
        now.mockRestore();
    });

    it('clears on demand', () => {
        setPending({ sessionId: 's1' }, { slot: 'room', intent: 'x' });
        clearPending({ sessionId: 's1' });
        expect(getPending({ sessionId: 's1' })).toBeUndefined();
    });
});
