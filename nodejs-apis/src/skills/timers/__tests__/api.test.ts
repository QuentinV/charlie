/**
 * Pins the `/api/timers` contract the Timers tab depends on: GET answers both
 * the live timers and the last rings (`finished`), so a single poll keeps the
 * whole page in sync, and a refused creation is a typed 400 rather than a
 * thrown mystery.
 *
 * `../service` is stubbed: this suite is about the route shape, not the registry
 * (`service.test.ts` owns the registry itself).
 */

jest.mock('../service', () => ({
    listTimers: jest.fn(() => []),
    lastFinishedTimers: jest.fn(() => []),
    newTimer: jest.fn(),
    cancelTimer: jest.fn(() => []),
}));

import { HttpError } from '../../../errors';
import {
    cancelTimer,
    lastFinishedTimers,
    listTimers,
    newTimer,
} from '../service';
import routes from '../api';

const listRoute = (routes as any)['timers'];
const idRoute = (routes as any)['timers/:id'];

const mockList = listTimers as jest.Mock;
const mockFinished = lastFinishedTimers as jest.Mock;
const mockNew = newTimer as jest.Mock;
const mockCancel = cancelTimer as jest.Mock;

const get = () =>
    listRoute.get.handler({ params: {}, query: {}, body: {}, headers: {} });
const post = (body: any) =>
    listRoute.post.handler({ params: {}, query: {}, body, headers: {} });
const del = (id: string) =>
    idRoute.delete.handler({ params: { id }, query: {}, body: {}, headers: {} });

beforeEach(() => {
    jest.clearAllMocks();
});

describe('GET /api/timers', () => {
    it('answers the live timers and the last rings', async () => {
        mockList.mockReturnValue([{ id: 'a', durationMs: 1000 }]);
        mockFinished.mockReturnValue([
            { label: 'Pates', durationMs: 600000, firedAt: 1, user: 'Quentin' },
        ]);

        await expect(get()).resolves.toEqual({
            timers: [{ id: 'a', durationMs: 1000 }],
            finished: [
                {
                    label: 'Pates',
                    durationMs: 600000,
                    firedAt: 1,
                    user: 'Quentin',
                },
            ],
        });
    });
});

describe('POST /api/timers', () => {
    it('creates from minutes, passing the normalized duration on', async () => {
        mockNew.mockReturnValue({ ok: true, timer: { id: 'x' } });

        await expect(post({ minutes: 10 })).resolves.toEqual({
            timer: { id: 'x' },
        });
        expect(mockNew).toHaveBeenCalledWith({
            durationMs: 600000,
            label: undefined,
            user: undefined,
        });
    });

    it('answers 400 with the reason when the duration is refused', async () => {
        mockNew.mockReturnValue({ ok: false, reason: 'too-long' });

        await expect(post({ durationMs: 30 * 3600 * 1000 })).rejects.toBeInstanceOf(
            HttpError
        );
    });
});

describe('DELETE /api/timers/:id', () => {
    it('cancels and reports what was dropped', async () => {
        mockCancel.mockReturnValue([{ id: 'a' }]);

        await expect(del('a')).resolves.toEqual({ cancelled: [{ id: 'a' }] });
        expect(mockCancel).toHaveBeenCalledWith('a');
    });
});
