import { guardCall, guardCalls, numberMentioned } from './guards';

/**
 * The guards are the reason a 270M model can be trusted with the house: they
 * refuse an invented number, an impossible step and an unknown tool, so a wrong
 * answer falls through instead of acting.
 */
const cooking = {
    steps: [
        'Faire revenir les oignons et l ail 3 minutes.',
        'Ajouter le riz arborio et nacrer 2 minutes.',
        'Mouiller avec le bouillon et laisser mijoter 18 minutes.',
    ],
    stepIndex: 0,
    ingredients: [{ name: 'oignons' }, { name: 'riz arborio' }, { name: 'bouillon' }],
};

describe('guardCall — vocabulary and evidence', () => {
    it('accepts a timer whose minutes are in the sentence', () => {
        const res = guardCall(
            { name: 'timer', args: { action: 'start', minutes: 8 } },
            { text: 'mets un minuteur de 8 minutes' }
        );

        expect(res.ok).toBe(true);
        if (res.ok) expect(res.call.args).toEqual({ action: 'start', minutes: 8 });
    });

    it('refuses a minute count nobody said', () => {
        const res = guardCall(
            { name: 'timer', args: { action: 'start', minutes: 30 } },
            { text: 'mets un minuteur pour les pates' }
        );

        expect(res.ok).toBe(false);
        if ('reason' in res) expect(res.reason).toBe('no-evidence:minutes');
    });

    it('accepts "une heure" and "1 h 30" as minutes', () => {
        expect(
            numberMentioned('mets un minuteur de une heure', 60, 'minutes')
        ).toBe(true);
        expect(numberMentioned('un minuteur de 1 h 30', 90, 'minutes')).toBe(true);
        expect(numberMentioned('dix minutes', 10, 'minutes')).toBe(true);
    });

    it('coerces a closed vocabulary and drops an unknown parameter', () => {
        const res = guardCall(
            {
                name: 'device_command',
                args: { action: 'ON', room: 'salon', foo: 'bar' },
            },
            { text: 'allume la lumiere du salon' }
        );

        expect(res.ok).toBe(true);
        if (res.ok) {
            expect(res.call.args.action).toBe('on');
            expect(res.call.args.foo).toBeUndefined();
        }
    });

    it('refuses an action outside the closed vocabulary', () => {
        const res = guardCall(
            { name: 'device_command', args: { action: 'toggle' } },
            { text: 'allume la lumiere' }
        );

        expect(res.ok).toBe(false);
        if ('reason' in res) expect(res.reason).toBe('missing:action');
    });

    it('refuses an unknown tool', () => {
        const res = guardCall({ name: 'launch_rocket', args: {} }, { text: 'go' });

        expect(res.ok).toBe(false);
        if ('reason' in res) expect(res.reason).toBe('unknown-action');
    });

    it('refuses a level that is not in the sentence, or out of range', () => {
        const invented = guardCall(
            { name: 'device_command', args: { action: 'on', level: 70 } },
            { text: 'baisse un peu la lumiere' }
        );
        expect(invented.ok).toBe(false);

        const tooHigh = guardCall(
            { name: 'device_command', args: { action: 'on', level: 150 } },
            { text: 'mets la lumiere a 150' }
        );
        expect(tooHigh.ok).toBe(false);
        if ('reason' in tooHigh) expect(tooHigh.reason).toBe('out-of-range:level');

        const fine = guardCall(
            { name: 'device_command', args: { action: 'on', level: 50 } },
            { text: 'mets la lumiere du salon a 50' }
        );
        expect(fine.ok).toBe(true);
    });
});

describe('guardCall — cooking containment', () => {
    it('refuses progress with no session: nobody is cooking', () => {
        const res = guardCall(
            { name: 'cook', args: { action: 'progress', ingredient: 'oignons' } },
            { text: "j'ai ajoute les oignons" }
        );

        expect(res.ok).toBe(false);
        if ('reason' in res) expect(res.reason).toBe('no-session');
    });

    it('accepts the step on screen and the next one, keeping the spoken number', () => {
        const onScreen = guardCall(
            {
                name: 'cook',
                args: { action: 'progress', step: 1, ingredient: 'oignons' },
            },
            { text: "j'ai ajoute les oignons", session: cooking }
        );
        expect(onScreen.ok).toBe(true);
        // Kept 1-based, exactly as the model said it: the numbering is the
        // consumer's business, not the guard's.
        if (onScreen.ok) expect(onScreen.call.args.step).toBe(1);

        const ahead = guardCall(
            {
                name: 'cook',
                args: { action: 'progress', step: 2, ingredient: 'riz arborio' },
            },
            { text: "j'ai mis le riz", session: cooking }
        );
        expect(ahead.ok).toBe(true);
        if (ahead.ok) expect(ahead.call.args.step).toBe(2);
    });

    it('refuses a step far ahead of the one on screen', () => {
        const res = guardCall(
            { name: 'cook', args: { action: 'progress', step: 3 } },
            { text: 'etape 3', session: cooking }
        );

        expect(res.ok).toBe(false);
        if ('reason' in res) expect(res.reason).toBe('out-of-range:step');
    });

    it('keeps the note but drops an ingredient the recipe does not have', () => {
        const res = guardCall(
            { name: 'cook', args: { action: 'progress', ingredient: 'chocolat' } },
            { text: "j'ai ajoute du chocolat", session: cooking }
        );

        expect(res.ok).toBe(true);
        if (res.ok) expect(res.call.args.ingredient).toBeUndefined();
    });

    it('lets a recipe be started with no session', () => {
        const res = guardCall(
            { name: 'cook', args: { action: 'start', query: 'gratin dauphinois' } },
            { text: 'cuisine le gratin dauphinois' }
        );

        expect(res.ok).toBe(true);
    });
});

describe('guardCalls', () => {
    it('keeps the accepted calls in order and reports the refused ones', () => {
        const { accepted, rejected } = guardCalls(
            [
                { name: 'timer', args: { action: 'start', minutes: 10 } },
                { name: 'timer', args: { action: 'start', minutes: 45 } },
                { name: 'info', args: { kind: 'time' } },
            ],
            { text: 'mets un minuteur de 10 minutes et donne moi l heure' }
        );

        expect(accepted.map((call) => call.name)).toEqual(['timer', 'info']);
        expect(rejected).toHaveLength(1);
        expect(rejected[0].reason).toBe('no-evidence:minutes');
    });

    it('accepts ask_llm on its reason alone (no summary to invent)', () => {
        const { accepted } = guardCalls(
            [{ name: 'ask_llm', args: { reason: 'substitution' } }],
            { text: "j'ai plus de creme fraiche, je mets quoi ?" }
        );

        expect(accepted[0].args).toEqual({ reason: 'substitution' });
    });

    it('refuses ask_llm without a reason', () => {
        const res = guardCall({ name: 'ask_llm', args: {} }, { text: 'pourquoi ?' });

        expect('reason' in res).toBe(true);
        if ('reason' in res) expect(res.reason).toBe('missing:reason');
    });
});