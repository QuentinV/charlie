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
});