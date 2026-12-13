import { IntentEntry, buildIntentTable, findIntent, matchIntentIn } from './nlu';

/**
 * Context-scoped intents.
 *
 * `contexts.cooking` in `intents.yml` holds the phrases that only mean
 * something while a dish is in progress ("suivant", "j'ai ajouté les oignons").
 * Outside that context they must be invisible; inside it they add to — never
 * replace — the global vocabulary.
 */
describe('context-scoped intents', () => {
    it('does not match a cooking phrase outside the cooking context', () => {
        expect(findIntent('suivant')).toBeUndefined();
        expect(findIntent("j'ai ajoute les oignons")).toBeUndefined();
        expect(findIntent('et ensuite')).toBeUndefined();
        expect(findIntent("j'ai fini")).toBeUndefined();
    });

    it('matches them once the cooking context is active', () => {
        expect(findIntent('suivant', { contexts: ['cooking'] })?.name).toBe(
            'cookProgress'
        );
        expect(findIntent('et ensuite', { contexts: ['cooking'] })?.name).toBe(
            'cookNext'
        );
        expect(findIntent("j'ai fini", { contexts: ['cooking'] })?.name).toBe(
            'cookFinish'
        );
    });

    it('fills the shared text slot from a context intent', () => {
        const res = findIntent("j'ai ajoute les oignons", {
            contexts: ['cooking'],
        });
        expect(res?.name).toBe('cookProgress');
        expect(res?.slots?.text).toBe('oignons');
    });

    it('keeps every global intent matchable while a context is active', () => {
        expect(
            findIntent('allume la lumiere du salon', { contexts: ['cooking'] })?.name
        ).toBe('turnOnDevice');
        expect(
            findIntent('mets un minuteur de 5 minutes', { contexts: ['cooking'] })?.name
        ).toBe('setTimer');
        expect(findIntent('bonjour', { contexts: ['cooking'] })?.name).toBe('greet');
    });

    it('keeps startCooking global, without the generic "je commence le"', () => {
        expect(findIntent('cuisine le gratin')?.name).toBe('startCooking');
        expect(findIntent('je commence le menage')).toBeUndefined();
    });

    it('ignores a context name no skill declares', () => {
        expect(findIntent('suivant', { contexts: ['nope'] })).toBeUndefined();
        expect(() => buildIntentTable(['nope'])).not.toThrow();
        expect(buildIntentTable(['nope']).some((entry) => entry.scoped)).toBe(false);
    });

    it('appends the context intents to the global ones', () => {
        const table = buildIntentTable(['cooking']);
        expect(table.some((entry) => entry.name === 'greet' && !entry.scoped)).toBe(
            true
        );
        expect(
            table.some((entry) => entry.name === 'cookProgress' && entry.scoped)
        ).toBe(true);
        expect(buildIntentTable().some((entry) => entry.scoped)).toBe(false);
    });

    it('routes every "what is next" phrasing to an intent that advances', () => {
        // `cookProgress` and `cookNext` both move on (see `cook.ts`): what matters
        // is that none of these falls through to a global intent — or to nothing.
        for (const said of [
            // The phrasings a cook actually used, taken from the logs — never
            // invented: "c est quoi apres" looked reasonable and matched nothing.
            'c est quoi l etape d apres',
            'c est quoi l etape suivante',
            'c est quoi la prochaine etape',
            'quelle est la prochaine etape',
            'l etape d apres',
            'on continue de cuisiner',
            'c est quoi ensuite',
            'c est quoi apres',
            'la suite',
            'la suivante',
            'passe a l etape suivante',
            'etape suivante',
            'suivant',
            'et ensuite',
            'on fait quoi maintenant',
            'termine',
        ]) {
            const name = findIntent(said, { contexts: ['cooking'] })?.name;
            expect(['cookProgress', 'cookNext']).toContain(name);
        }
    });

    it('never lets a global intent steal a cooking phrase', () => {
        // Logged live: "c est quoi l etape d apres" answered `whoAreYou` — its
        // "c est qui" scores 0.769 on the utterance's first three words
        // ("c est quoi"), just above the 0.75 threshold, because everything after
        // the trigger is free text. A scoped trigger that **is** the prefix scores
        // 1.0 and wins: the generic vocabulary is never tightened.
        expect(
            findIntent('c est quoi l etape d apres', { contexts: ['cooking'] })
                ?.name
        ).toBe('cookNext');
        expect(
            findIntent('c est quoi l etape suivante', { contexts: ['cooking'] })
                ?.name
        ).toBe('cookNext');
        // And outside a dish the same phrase is still the global one: scoped.
        expect(findIntent('c est quoi l etape d apres')?.name).toBe('whoAreYou');
    });
});

/**
 * The precedence rule is exercised on a synthetic table: an exact tie between a
 * global and a scoped trigger means the sentence is ambiguous outside the
 * context, so the context wins — and nothing else does.
 */
describe('context precedence', () => {
    const entry = (
        name: string,
        trigger: string,
        scoped: boolean
    ): IntentEntry => ({ name, config: { starts: [trigger] }, scoped });

    it('prefers the scoped intent on an exact tie, whatever the order', () => {
        const global = entry('globalThing', 'c est fait', false);
        const scoped = entry('scopedThing', 'c est fait', true);

        expect(matchIntentIn("c'est fait", [global, scoped])?.name).toBe(
            'scopedThing'
        );
        expect(matchIntentIn("c'est fait", [scoped, global])?.name).toBe(
            'scopedThing'
        );
    });

    it('still prefers the longer trigger over a scoped one', () => {
        const table = [
            entry('shortScoped', 'baisse', true),
            entry('longGlobal', 'baisse le volume', false),
        ];
        expect(matchIntentIn('baisse le volume du salon', table)?.name).toBe(
            'longGlobal'
        );
    });

    it('still prefers a better score over a scoped one', () => {
        const table = [
            entry('scopedFuzzy', 'allume la lumiere', true),
            entry('globalExact', 'allume la lampe', false),
        ];
        expect(matchIntentIn('allume la lampe', table)?.name).toBe('globalExact');
    });

    it('ignores a fuzzy global guess while a context is active', () => {
        const table = [
            entry('whoAreYou', 'c est qui', false),
            entry('scopedThing', 'prochaine etape', true),
        ];

        // "c est quoi l etape d apres" scores 0.769 on "c est qui" (its first
        // three words), above the 0.75 threshold — which is how a cooking question
        // answered "Je suis Charlie…" (logged live). A guess never answers for a
        // context: the scoped triggers get their chance, or nothing does.
        expect(
            matchIntentIn('c est quoi l etape d apres', table)
        ).toBeUndefined();

        // An exact match is not a guess, whatever its scope.
        expect(matchIntentIn('c est qui', table)?.name).toBe('whoAreYou');

        // Without a context there is nothing to protect: unchanged.
        expect(
            matchIntentIn('c est quoi l etape d apres', [table[0]])?.name
        ).toBe('whoAreYou');
    });
});