import {
    memoryHintFrom,
    oneLine,
    renderStateWindow,
    renderUserTurn,
    routerPrefix,
} from './window';

/**
 * The window is the only part of the router prompt that is prefilled on every
 * turn, so its exact shape is a performance decision as much as a format one:
 * a test pins the bytes, so adding a volatile field to the "static" half would
 * show up here instead of as a latency regression on a 2-core CPU.
 */
describe('renderStateWindow', () => {
    it('renders a cooking turn, 1-based for the reader', () => {
        const window = renderStateWindow({
            device: 'echo-cook',
            mode: 'cooking',
            step: {
                index: 2,
                total: 7,
                current: 'Faire revenir les oignons et l ail 3 minutes.',
                next: 'Ajouter le riz arborio et nacrer 2 minutes.',
            },
            timers: [{ label: 'pâtes', ms: 4 * 60 * 1000 }],
            memoryHint: 'dernier=lampe du salon',
        });

        expect(window).toBe(
            [
                '[APPAREIL=echo-cook MODE=cooking ETAPE=3/7]',
                'COURANTE: Faire revenir les oignons et l ail 3 minutes.',
                'SUIVANTE: Ajouter le riz arborio et nacrer 2 minutes.',
                'MINUTEURS: pâtes 4 min',
                'MEMOIRE: dernier=lampe du salon',
            ].join('\n')
        );
    });

    it('renders a browsing turn from a speaker without empty lines', () => {
        expect(
            renderStateWindow({ device: 'speaker', mode: 'browsing' })
        ).toBe('[APPAREIL=speaker MODE=browsing]');
    });

    it('ignores a step outside cooking mode', () => {
        const window = renderStateWindow({
            device: 'speaker',
            mode: 'browsing',
            step: { index: 0, total: 3, current: 'Couper les oignons.' },
        });

        expect(window).toBe('[APPAREIL=speaker MODE=browsing]');
    });

    it('keeps only the three newest timers, unnamed ones included', () => {
        const window = renderStateWindow({
            device: 'echo-cook',
            mode: 'cooking',
            timers: [
                { label: 'four', ms: 20 * 60 * 1000 },
                { label: 'pâtes', ms: 10 * 60 * 1000 },
                { ms: 5 * 60 * 1000 },
                { label: 'thé', ms: 60 * 1000 },
            ],
        });

        expect(window).toContain('MINUTEURS: pâtes 10 min, 5 min, thé 1 min');
        expect(window).not.toContain('four');
    });

    it('truncates a long merged step', () => {
        const window = renderStateWindow({
            device: 'speaker',
            mode: 'cooking',
            step: { index: 0, total: 2, current: 'a'.repeat(500) },
        });

        const line = window.split('\n')[1];
        expect(line.startsWith('COURANTE: aaa')).toBe(true);
        expect(line.length).toBeLessThan(230);
        expect(line.endsWith('...')).toBe(true);
    });

    it('is byte-identical for the same state (the cache depends on it)', () => {
        const state = {
            device: 'echo-cook' as const,
            mode: 'cooking' as const,
            step: { index: 1, total: 4, current: 'Nacrer.', next: 'Mouiller.' },
            timers: [{ label: 'riz', ms: 120000 }],
        };

        expect(renderStateWindow(state)).toBe(renderStateWindow(state));
    });
});

describe('renderUserTurn', () => {
    it('puts the utterance last, after the state', () => {
        const prompt = renderUserTurn(
            { device: 'echo-cook', mode: 'cooking', step: { index: 0, total: 2, current: 'Eplucher.' } },
            "j'ai ajoute les oignons"
        );

        const lines = prompt.split('\n');
        expect(lines[lines.length - 1]).toBe("UTILISATEUR: j'ai ajoute les oignons");
    });

    it('flattens a multi-line utterance into one line', () => {
        const prompt = renderUserTurn(
            { device: 'speaker', mode: 'browsing' },
            'allume\nla   lumiere'
        );

        expect(prompt.endsWith('UTILISATEUR: allume la lumiere')).toBe(true);
    });
});

describe('memoryHintFrom', () => {
    it('carries the last device, the preferences and one fact', () => {
        const hint = memoryHintFrom({
            context: { activeDeviceName: 'Lampe du salon', at: 0 },
            profile: {
                user: 'ada',
                updated: new Date(),
                preferences: { 'light.level': 30, diet: 'vegetarien' },
                facts: ['n aime pas le cumin', 'a un chat'],
                topics: {},
            },
            log: [],
        } as any);

        expect(hint).toBe(
            'dernier=Lampe du salon; pref=light.level=30, diet=vegetarien; info=n aime pas le cumin'
        );
    });

    it('answers nothing without a view', () => {
        expect(memoryHintFrom(undefined)).toBeUndefined();
    });
});

describe('routerPrefix', () => {
    it('is the static instruction block and holds no turn state', () => {
        const prefix = routerPrefix();

        expect(prefix).toContain('routeur d actions');
        expect(prefix).not.toContain('APPAREIL=');
        expect(prefix).not.toContain('UTILISATEUR');
    });
});

describe('oneLine', () => {
    it('collapses whitespace and bounds the length', () => {
        expect(oneLine(' a\n\tb ', 20)).toBe('a b');
        expect(oneLine('abcdef', 5)).toBe('ab...');
    });
});