import {
    activeRecipe,
    addNote,
    addTimerNote,
    buildRecap,
    closeSession,
    finishSession,
    getSession,
    getSessionByEchoIp,
    ipKey,
    openSession,
    renderSessionContext,
    resetCookForTest,
    sessionKey,
    syncStep,
} from './session';

/** A stored recipe, minimal but shaped like the real `RecipeRecord`. */
const record = (steps: string[]) =>
    ({
        _id: 'r1',
        summary: 'Gratin',
        recipe: {
            title: 'Gratin dauphinois',
            steps,
            ingredients: [{ name: 'Oignons' }, { name: 'Creme fraiche' }],
            prepTimeS: 0,
            cookTimeS: 0,
        },
    }) as any;

const MAC = 'aa:bb:cc:dd:ee:ff';
const START = 1_000_000;

describe('cooking session', () => {
    beforeEach(() => resetCookForTest());

    it('normalises a dashed MAC but leaves an address alone', () => {
        expect(sessionKey('AA-BB-CC-DD-EE-FF')).toBe(MAC);
        expect(sessionKey('192.168.1.42')).toBe('192.168.1.42');
    });

    it('opens on the first step and remembers when it started', () => {
        const session = openSession('AA-BB-CC-DD-EE-FF', record(['a', 'b', 'c']), START);
        expect(session?.key).toBe(MAC);
        expect(session?.recipeId).toBe('r1');
        expect(session?.stepIndex).toBe(0);
        expect(session?.reachedAt).toEqual([START]);
        expect(getSession(MAC)?.title).toBe('Gratin dauphinois');
    });

    it('restarts instead of resuming when a recipe is picked again', () => {
        openSession(MAC, record(['a', 'b']), START);
        syncStep(MAC, 1, START + 5000);
        const again = openSession(MAC, record(['a', 'b']), START + 60000);
        expect(again?.stepIndex).toBe(0);
        expect(again?.reachedAt).toEqual([START + 60000]);
    });

    it('clamps a step and keeps the first time it was reached', () => {
        openSession(MAC, record(['a', 'b', 'c']), START);
        syncStep(MAC, 1, START + 1000);
        syncStep(MAC, 9, START + 2000);
        syncStep(MAC, 2, START + 3000);
        const session = getSession(MAC)!;
        expect(session.stepIndex).toBe(2);
        expect(session.reachedAt[1]).toBe(START + 1000);
        expect(session.reachedAt[2]).toBe(START + 2000);
    });

    it('builds the recap from the step timestamps', () => {
        openSession(MAC, record(['a', 'b', 'c']), START);
        syncStep(MAC, 1, START + 60000);
        syncStep(MAC, 2, START + 120000);
        finishSession(MAC, START + 180000);
        addNote(MAC, "j'ai ajoute les oignons", START + 30000);
        addTimerNote(MAC, { label: 'Oignons', ms: 600000, at: START + 30000 });

        const session = getSession(MAC)!;
        const recap = buildRecap(session);
        expect(recap.totalMs).toBe(180000);
        expect(recap.steps.map((step) => step.ms)).toEqual([60000, 60000, 60000]);
        expect(recap.timers).toEqual([{ label: 'Oignons', ms: 600000 }]);
        expect(recap.notes).toEqual(["j'ai ajoute les oignons"]);
    });

    it('gives a step with no time of its own no duration', () => {
        openSession(MAC, record(['a', 'b', 'c']), START);
        // Jump straight to the last step: the middle one was never shown.
        syncStep(MAC, 2, START + 90000);
        finishSession(MAC, START + 120000);
        const recap = buildRecap(getSession(MAC)!);
        expect(recap.steps[1].ms).toBe(0);
        expect(recap.steps[2].ms).toBe(30000);
    });

    it('forgets the session when it is closed', () => {
        openSession(MAC, record(['a']), START);
        expect(closeSession(MAC)).toBe(true);
        expect(getSession(MAC)).toBeUndefined();
    });

    it('hands the template the recipe it is cooking', () => {
        openSession(MAC, record(['a', 'b']), START);
        const recipe = activeRecipe(getSession(MAC));
        expect(recipe?.id).toBe('r1');
        expect(recipe?.steps).toEqual(['a', 'b']);
        expect(recipe?.ingredients).toHaveLength(2);
    });

    it('describes the dish for a question the intent router cannot answer', () => {
        openSession(MAC, record(['Couper les oignons.', 'Ajouter la creme.']), START);
        syncStep(MAC, 1, START + 1000);
        const context = renderSessionContext(getSession(MAC))!;
        expect(context).toContain('Gratin dauphinois');
        expect(context).toContain('Current step 2/2: Ajouter la creme.');
        expect(context).toContain('Oignons');
        expect(context).toContain('last step');
        expect(renderSessionContext(undefined)).toBeUndefined();
    });

    it('finds the session from the address a voice turn arrives on', () => {
        openSession(MAC, record(['a']), START, '192.168.1.42');

        expect(getSessionByEchoIp('192.168.1.42')?.key).toBe(MAC);
        // The socket address is not always in the shape the browser shows.
        expect(getSessionByEchoIp('::ffff:192.168.1.42')?.key).toBe(MAC);
        expect(getSessionByEchoIp('[192.168.1.42]')?.key).toBe(MAC);
        expect(getSessionByEchoIp('10.0.0.9')).toBeUndefined();
    });

    it('normalises an address to the key the device reports', () => {
        expect(ipKey('::FFFF:192.168.1.42')).toBe('192.168.1.42');
        expect(ipKey('[192.168.1.42]')).toBe('192.168.1.42');
        expect(ipKey('  192.168.1.42 ')).toBe('192.168.1.42');
        expect(ipKey(undefined)).toBe('');
    });

    it('forgets the address when the session closes', () => {
        openSession(MAC, record(['a']), START, '192.168.1.42');
        closeSession(MAC);
        expect(getSessionByEchoIp('192.168.1.42')).toBeUndefined();
    });
});