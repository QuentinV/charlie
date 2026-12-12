import { tools } from './cook';
import { findEchoSettingsByIp } from '../../../echo/identity';
import {
    getSession,
    openSession,
    resetCookForTest,
    sessionKey,
    syncStep,
} from '../../../echo/cook/session';
import { setPending } from '../../../ai/pending';
import { isActable, matchRecipeByTitle } from '../../../skills/recipes';
import { newTimer } from '../../../skills/timers/service';

jest.mock('../../../echo/identity', () => ({
    findEchoSettingsByIp: jest.fn(),
}));



jest.mock('../../../skills/recipes', () => ({
    isActable: jest.fn(),
    matchRecipeByTitle: jest.fn(),
    getRecipe: jest.fn(),
    addRecipeToShopping: jest.fn(),
}));

jest.mock('../../../ai/pending', () => ({
    setPending: jest.fn(),
}));

jest.mock('../../../skills/timers/service', () => ({
    newTimer: jest.fn(),
    listTimers: jest.fn(() => []),
    cancelTimer: jest.fn(() => []),
    cancelAll: jest.fn(() => 0),
}));

const MAC = 'aa:bb:cc:dd:ee:ff';
const IP = '192.168.1.42';

const settings = findEchoSettingsByIp as jest.Mock;
const byTitle = matchRecipeByTitle as jest.Mock;
const actable = isActable as jest.Mock;
const pending = setPending as jest.Mock;
const timer = newTimer as jest.Mock;

const RECORD = {
    _id: 'r1',
    summary: '',
    recipe: {
        title: 'Gratin dauphinois',
        steps: [
            'Eplucher les pommes de terre.',
            'Faire revenir les oignons 10 minutes.',
            'Ajouter la creme fraiche.',
        ],
        ingredients: [
            { name: 'Pommes de terre' },
            { name: 'Oignons' },
            { name: 'Creme fraiche' },
        ],
        prepTimeS: 0,
        cookTimeS: 0,
    },
} as any;

/** What the matcher returns for a title it recognises. */
const MATCH = { record: RECORD, distance: 0, kind: 'exact' } as any;

const run = (name: keyof typeof tools, req: any) =>
    (tools[name].exec as any)({ echoIp: IP, ...req });

beforeEach(() => {
    jest.clearAllMocks();
    resetCookForTest();
    settings.mockResolvedValue({ mac: MAC });
    byTitle.mockResolvedValue(MATCH);
    actable.mockReturnValue(true);
    timer.mockReturnValue({
        ok: true,
        timer: { durationMs: 600000, label: 'Oignons' },
    });
});

describe('cook voice tools', () => {
    it('starts a stored recipe by name and publishes it', async () => {
        const answer = await run('startCooking', { slots: { text: 'gratin' } });

        expect(byTitle).toHaveBeenCalledWith('gratin');
        expect(sessionKey(getSession(MAC)?.key)).toBe(MAC);
        expect(getSession(MAC)?.stepIndex).toBe(0);
        expect(String(answer)).toContain('Gratin dauphinois');
    });

    it('answers that it does not know the recipe', async () => {
        byTitle.mockResolvedValue(undefined);
        const answer = await run('startCooking', { slots: { text: 'gratin' } });
        expect(String(answer)).not.toBe('cook.unknownRecipe');
    });

    it('offers a close recipe instead of starting the wrong dish', async () => {
        byTitle.mockResolvedValue({
            record: RECORD,
            distance: 0.375,
            kind: 'fuzzy',
        });
        actable.mockReturnValue(false);

        const answer = await run('startCooking', {
            slots: { text: 'gratin dolfinois' },
            user: 'alice',
            sessionId: 's1',
        });

        // No session, no step published, no timer: a question, not a dish.
        expect(getSession(MAC)).toBeUndefined();
        expect(pending).toHaveBeenCalledWith(
            { user: 'alice', sessionId: 's1' },
            expect.objectContaining({
                slot: 'text',
                intent: 'startCooking',
                options: ['Gratin dauphinois'],
            })
        );
        expect(String(answer)).toContain('Gratin dauphinois');
    });

    it('turns a reported ingredient into a timer and the next step', async () => {
        openSession(MAC, RECORD, Date.now());
        syncStep(MAC, 1, Date.now());

        const answer = await run('cookProgress', { slots: { text: 'les oignons' } });

        expect(timer).toHaveBeenCalledWith(
            expect.objectContaining({ durationMs: 600000, label: 'Oignons' })
        );
        const session = getSession(MAC)!;
        expect(session.stepIndex).toBe(2);
        expect(session.notes.map((note) => note.text)).toContain('les oignons');
        expect(session.timers).toHaveLength(1);
        expect(String(answer)).toContain('Ajouter la creme fraiche');
    });

    it('remembers an ingredient that belongs to a later step without skipping', async () => {
        openSession(MAC, RECORD, Date.now());

        const answer = await run('cookProgress', {
            slots: { text: 'la creme fraiche' },
        });

        expect(timer).not.toHaveBeenCalled();
        expect(getSession(MAC)?.stepIndex).toBe(0);
        expect(getSession(MAC)?.notes).toHaveLength(1);
        expect(String(answer)).toContain('Eplucher les pommes de terre');
    });

    it('advances anyway when the sentence names no ingredient', async () => {
        openSession(MAC, RECORD, Date.now());
        const answer = await run('cookProgress', { freeText: "c'est fait" });
        expect(getSession(MAC)?.stepIndex).toBe(1);
        expect(String(answer)).toContain('Faire revenir les oignons');
    });

    it('moves on when the cook asks what is next', async () => {
        openSession(MAC, RECORD, Date.now());
        const answer = await run('cookNext', {});

        // "et ensuite ?" advances: reading the step that is already on screen
        // back was the repeat the cook kept hearing.
        expect(getSession(MAC)?.stepIndex).toBe(1);
        expect(String(answer)).toContain('2 sur 3');
        expect(String(answer)).toContain('Faire revenir les oignons');
    });

    it('reads one step, not the one after it', async () => {
        // The cook's own scenario: 4 steps, step 1 done → step 2 is read, and
        // step 3 — the preview written small on the screen — is never spoken.
        const four = {
            ...RECORD,
            recipe: {
                ...RECORD.recipe,
                steps: [
                    'Eplucher les pommes de terre.',
                    'Faire revenir les oignons 10 minutes.',
                    'Ajouter la creme fraiche.',
                    'Enfourner 30 minutes.',
                ],
            },
        };
        byTitle.mockResolvedValue({ record: four, distance: 0, kind: 'exact' });
        await run('startCooking', { slots: { text: 'gratin' } });

        const answer = await run('cookProgress', { freeText: "c'est fait" });

        expect(String(answer)).toContain('Faire revenir les oignons');
        expect(String(answer)).not.toContain('Ajouter la creme fraiche');
        expect(String(answer)).not.toContain('Enfourner');
    });

    it('finishes the dish, publishes the recap and remembers the total', async () => {
        openSession(MAC, RECORD, Date.now() - 60000);
        const answer = await run('cookFinish', {});

        const session = getSession(MAC)!;
        expect(session.finishedAt).toBeGreaterThan(session.startedAt);
        expect(String(answer)).toContain('Bon app');
    });

    it('says so when no dish is in progress', async () => {
        const answer = await run('cookProgress', { slots: { text: 'les oignons' } });
        expect(String(answer)).not.toBe('cook.noSession');
        // No session anywhere: the turn pipeline must not read the settings
        // store just to learn that nobody is cooking.
        expect(settings).not.toHaveBeenCalled();
    });

    it('finds the session of a speaking device from memory', async () => {
        openSession(MAC, RECORD, Date.now(), IP);
        settings.mockClear();

        const answer = await run('cookNext', {});

        expect(settings).not.toHaveBeenCalled();
        expect(String(answer)).toContain('Faire revenir les oignons');
    });
});