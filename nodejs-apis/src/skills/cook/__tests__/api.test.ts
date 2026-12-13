/**
 * Pins what the Echo's C++ pages read out of `GET /api/cook/:id`.
 *
 * The 10.1" overview prints the steps and the 3.5" aux view the ingredients, so
 * the session payload must carry `stepTexts` (the steps themselves, not just
 * their count), printable `ingredients` lines and `stepTimers` (the step view's
 * timer button: the delay to start and the text to print) — `echo_screen_rest.cpp`
 * fills the model from exactly this JSON.
 *
 * `../echo/cook/session` is stubbed: this suite is about the route shape, the
 * session registry itself is covered by `echo/cook/session.test.ts`.
 */

jest.mock('../../../echo/cook/session', () => ({
    getSession: jest.fn(),
    listSessions: jest.fn(() => []),
    openSession: jest.fn(),
    closeSession: jest.fn(),
    finishSession: jest.fn(),
    syncStep: jest.fn(),
    addNote: jest.fn(),
    addTimerNote: jest.fn(),
    buildRecap: jest.fn(() => ({})),
}));
jest.mock('../../recipes', () => ({
    getRecipe: jest.fn(),
    addRecipeToShopping: jest.fn(),
}));
jest.mock('../../timers/service', () => ({ newTimer: jest.fn() }));

import { HttpError } from '../../../errors';
import { addTimerNote, getSession } from '../../../echo/cook/session';
import { newTimer } from '../../timers/service';
import routes from '../api';

const mockGetSession = getSession as jest.Mock;
const mockAddTimerNote = addTimerNote as jest.Mock;
const mockNewTimer = newTimer as jest.Mock;
const sessionRoute = (routes as any)['cook/:id'];
const timerRoute = (routes as any)['cook/:id/timer'];
const get = (id: string) =>
    sessionRoute.get.handler({
        params: { id },
        query: {},
        body: {},
        headers: {},
    });
const postTimer = (id: string, body: any) =>
    timerRoute.post.handler({
        params: { id },
        query: {},
        body,
        headers: {},
        ip: '192.168.1.20',
    });

beforeEach(() => {
    jest.clearAllMocks();
});

describe('GET /api/cook/:id', () => {
    it('carries the step texts and the printable ingredient lines', async () => {
        mockGetSession.mockReturnValue({
            key: 'aa:bb:cc:dd:ee:ff',
            recipeId: 'r1',
            title: 'Gratin dauphinois',
            steps: ['Eplucher les pommes de terre', 'Enfourner 45 minutes'],
            ingredients: [
                { name: 'Pommes de terre', quantity: 1, unit: 'kg' },
                { name: 'Creme fraiche' },
                {
                    name: 'Muscade',
                    quantity: 0.5,
                    unit: 'c. a cafe',
                    note: 'facultatif',
                },
            ],
            stepIndex: 1,
            startedAt: 1,
            reachedAt: [1, 2],
            timers: [],
            notes: [],
        });

        await expect(get('aa-bb-cc-dd-ee-ff')).resolves.toEqual({
            mac: 'aa:bb:cc:dd:ee:ff',
            recipeId: 'r1',
            title: 'Gratin dauphinois',
            step: 2,
            steps: 2,
            stepTexts: ['Eplucher les pommes de terre', 'Enfourner 45 minutes'],
            stepTimers: [null, { ms: 45 * 60 * 1000, text: '45 min' }],
            ingredients: [
                '1 kg Pommes de terre',
                'Creme fraiche',
                '0,5 c. a cafe Muscade (facultatif)',
            ],
            startedAt: 1,
            finishedAt: undefined,
            timers: 0,
            notes: [],
        });
    });

    it('answers nothing when the device has no session', async () => {
        mockGetSession.mockReturnValue(undefined);

        await expect(get('aa-bb-cc-dd-ee-ff')).resolves.toBeNull();
    });

    it('carries the timer of each step: the longest delay it names', async () => {
        mockGetSession.mockReturnValue({
            key: 'aa:bb:cc:dd:ee:ff',
            recipeId: 'r2',
            title: 'Boeuf bourguignon',
            steps: ['Saisir 2 minutes, puis laisser mijoter 1 h 30', 'Servir'],
            ingredients: [],
            stepIndex: 0,
            startedAt: 1,
            reachedAt: [1],
            timers: [],
            notes: [],
        });

        await expect(get('aa-bb-cc-dd-ee-ff')).resolves.toMatchObject({
            stepTimers: [{ ms: 5400000, text: '1 h 30' }, null],
        });
    });
});

describe('POST /api/cook/:id/timer', () => {
    it('starts the timer and records it in the session recap', async () => {
        mockNewTimer.mockReturnValue({
            ok: true,
            timer: { id: 't1', durationMs: 2700000, label: 'Etape 2' },
        });

        await expect(
            postTimer('aa-bb-cc-dd-ee-ff', { ms: 2700000, label: 'Etape 2' })
        ).resolves.toEqual({
            ok: true,
            timer: { id: 't1', durationMs: 2700000, label: 'Etape 2' },
        });

        expect(mockNewTimer).toHaveBeenCalledWith({
            durationMs: 2700000,
            label: 'Etape 2',
            echoIp: '192.168.1.20',
        });
        // The recap lists the timers that ran during the dish.
        expect(mockAddTimerNote).toHaveBeenCalledWith('aa-bb-cc-dd-ee-ff', {
            label: 'Etape 2',
            ms: 2700000,
            at: expect.any(Number),
        });
    });

    it('answers 400 with the reason when the timer is refused', async () => {
        mockNewTimer.mockReturnValue({ ok: false, reason: 'too-long' });

        await expect(
            postTimer('aa-bb-cc-dd-ee-ff', { ms: 30 * 3600 * 1000 })
        ).rejects.toBeInstanceOf(HttpError);
        expect(mockAddTimerNote).not.toHaveBeenCalled();
    });
});
