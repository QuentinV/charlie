import { pick, t } from './index';

describe('langs', () => {
    it('t() answers a key with its French phrasing', () => {
        expect(t('greet.response')).toBe("Salut, comment tu vas aujourd'hui ?");
    });

    it('pick() returns a phrasing, never the key', () => {
        const seen = new Set<string>();
        for (let i = 0; i < 200; i++) seen.add(pick('answers.done'));

        for (const phrasing of seen) expect(phrasing).not.toContain('answers.');
        expect(seen).toContain("C'est fait.");
        // A family with several phrasings actually varies.
        expect(seen.size).toBeGreaterThan(1);
    });

    it('pick() covers every phrasing — the count comes from the file', () => {
        const seen = new Set<string>();
        for (let i = 0; i < 500; i++) seen.add(pick('answers.impossible'));
        expect(seen.size).toBe(5);
    });

    it('pick() throws on an unknown family rather than speaking the key', () => {
        // Polyglot answers a missing key with the key itself: `pick()` must be the
        // one place that refuses, so a typo can never reach a speaker.
        expect(() => pick('answers.typo')).toThrow(/answers\.typo/);
    });

    it('names the short labels by family too', () => {
        expect(t('answers.short.done')).toBe('Ok');
        expect(t('answers.short.unknown')).toBe('Comprends pas');
    });
});