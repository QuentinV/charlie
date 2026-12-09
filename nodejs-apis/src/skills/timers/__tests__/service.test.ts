import { announce } from '../../../echo/announce';
import { sendPushNotifcation } from '../../../core/notifications';
import {
    broadcastToConnectedEchos,
    sendToConnectedEchos,
} from '../../../echo/service';
import { MAX_TIMER_MS } from '../service.logic';
import {
    cancelTimer,
    lastFinishedTimers,
    listTimers,
    newTimer,
    PANEL_TIMERS_MAX,
    panelTimers,
    pushTimersToEcho,
    resetTimersForTest,
    TIMER_HISTORY,
} from '../service';

jest.mock('../../../echo/announce', () => ({
    announce: jest.fn(async () => 1),
}));
jest.mock('../../../manager/services/activities', () => ({
    log: jest.fn(async () => undefined),
}));
jest.mock('../../../core/notifications', () => ({
    sendPushNotifcation: jest.fn(async () => undefined),
}));
// The panel push goes through `echo/service` (which reaches the live sockets in
// `echo/listen`): stubbed so this suite stays about the registry, and mocked so
// the broadcast can be asserted.
jest.mock('../../../echo/service', () => ({
    broadcastToConnectedEchos: jest.fn(async () => undefined),
    sendToConnectedEchos: jest.fn(async () => undefined),
}));

const mockAnnounce = announce as jest.MockedFunction<typeof announce>;
const mockPush = sendPushNotifcation as jest.MockedFunction<
    typeof sendPushNotifcation
>;
const mockBroadcast = broadcastToConnectedEchos as jest.MockedFunction<
    typeof broadcastToConnectedEchos
>;
const mockSend = sendToConnectedEchos as jest.MockedFunction<
    typeof sendToConnectedEchos
>;

/** The message announced by the first ring. */
const announced = () => mockAnnounce.mock.calls[0]?.[0] as string;

describe('timers', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        mockAnnounce.mockClear();
        mockPush.mockClear();
        mockBroadcast.mockClear();
        mockSend.mockClear();
        resetTimersForTest();
    });

    afterEach(() => {
        resetTimersForTest();
        jest.useRealTimers();
    });

    test('creates a timer out of the spoken slots', () => {
        const result = newTimer({
            slots: { timeUnit: 'min', number: '5' },
            label: 'pates',
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.timer.durationMs).toBe(300000);
        expect(result.timer.remainingMs).toBe(300000);
        expect(result.timer.label).toBe('pates');
        expect(listTimers()).toHaveLength(1);
    });

    test('rings once, then is gone', () => {
        newTimer({ slots: { timeUnit: 'min', number: '5' } });
        expect(mockAnnounce).not.toHaveBeenCalled();

        jest.advanceTimersByTime(300000);

        expect(mockAnnounce).toHaveBeenCalledTimes(1);
        expect(announced()).toContain('5 minutes');
        expect(listTimers()).toHaveLength(0);

        jest.advanceTimersByTime(60000);
        expect(mockAnnounce).toHaveBeenCalledTimes(1);
    });

    test('answers the echo that asked for the reminder', () => {
        newTimer({ durationMs: 1000, echoIp: '192.168.1.10' });

        jest.advanceTimersByTime(1000);

        // `chime: true` is the difference between a spoken note and an oven
        // alarm: the tone plays first, then the sentence.
        expect(mockAnnounce).toHaveBeenCalledWith(expect.any(String), {
            echoIp: '192.168.1.10',
            chime: true,
        });
    });

    test('says what the timer was for', () => {
        newTimer({
            slots: { timeUnit: 'sec', number: '30' },
            label: 'pates',
        });

        jest.advanceTimersByTime(30000);

        expect(announced()).toContain('pates');
    });

    test('pushes the ring to subscribed browsers with the same sentence', () => {
        newTimer({ durationMs: 60000, label: 'pates' });
        expect(mockPush).not.toHaveBeenCalled();

        jest.advanceTimersByTime(60000);

        expect(mockPush).toHaveBeenCalledTimes(1);
        const notification = mockPush.mock.calls[0]?.[0];
        expect(notification?.title).toBeTruthy();
        expect(notification?.body).toContain('pates');
    });

    test('a labelled timer replaces the previous one of the same label', () => {
        newTimer({ durationMs: 600000, label: 'pates' });
        newTimer({ durationMs: 120000, label: 'Pâtes' });

        expect(listTimers()).toHaveLength(1);

        jest.advanceTimersByTime(120000);
        expect(mockAnnounce).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(600000);
        expect(mockAnnounce).toHaveBeenCalledTimes(1);
    });

    test('keeps unnamed timers apart and lists the soonest first', () => {
        newTimer({ slots: { timeUnit: 'min', number: '1' } });
        newTimer({ slots: { timeUnit: 'min', number: '2' } });

        expect(listTimers()).toHaveLength(2);

        jest.advanceTimersByTime(60000);
        expect(mockAnnounce).toHaveBeenCalledTimes(1);
        expect(announced()).toContain('1 minute');

        jest.advanceTimersByTime(60000);
        expect(mockAnnounce).toHaveBeenCalledTimes(2);
    });

    test('refuses a request with no usable duration', () => {
        expect(newTimer({})).toEqual({ ok: false, reason: 'missing' });
        expect(newTimer({ slots: { timeUnit: 'min' } })).toEqual({
            ok: false,
            reason: 'missing',
        });
        expect(listTimers()).toHaveLength(0);
    });

    test('accepts up to 24 h and refuses beyond, instead of shortening', () => {
        expect(newTimer({ durationMs: 30 * 3600 * 1000 })).toEqual({
            ok: false,
            reason: 'too-long',
        });
        expect(listTimers()).toHaveLength(0);

        // The cap is a constant, not a setting: exactly 24 h is still a timer.
        expect(newTimer({ durationMs: MAX_TIMER_MS }).ok).toBe(true);
    });

    test('cancels by label and by id, and never rings a cancelled one', () => {
        const labelled = newTimer({ durationMs: 60000, label: 'the' });
        const other = newTimer({ durationMs: 60000 });
        expect(labelled.ok && other.ok).toBe(true);
        if (!other.ok) return;

        expect(cancelTimer('the')).toHaveLength(1);
        expect(cancelTimer(other.timer.id)).toHaveLength(1);
        expect(cancelTimer('nothing')).toHaveLength(0);

        jest.advanceTimersByTime(60000);
        expect(mockAnnounce).not.toHaveBeenCalled();
        expect(listTimers()).toHaveLength(0);
    });

    test('cancels nothing without a name (the action picks the only one)', () => {
        newTimer({ durationMs: 60000 });

        expect(cancelTimer()).toHaveLength(0);
        expect(listTimers()).toHaveLength(1);
    });

    test('keeps what rang for the kitchen panel, most recent first', () => {
        newTimer({ durationMs: 600000, label: 'Pates', user: 'Quentin' });

        jest.advanceTimersByTime(600000);

        expect(lastFinishedTimers()).toEqual([
            {
                label: 'Pates',
                durationMs: 600000,
                firedAt: expect.any(Number),
                createdAt: expect.any(Number),
                user: 'Quentin',
            },
        ]);
    });

    test('a cancelled timer never shows up as finished', () => {
        newTimer({ durationMs: 60000, label: 'the' });
        cancelTimer('the');

        expect(lastFinishedTimers()).toEqual([]);
    });

    test('keeps only the last rings', () => {
        for (let i = 0; i < TIMER_HISTORY + 2; i += 1) {
            newTimer({ durationMs: 1000, label: `m${i}` });
            jest.advanceTimersByTime(1000);
        }

        const kept = lastFinishedTimers();
        expect(kept).toHaveLength(TIMER_HISTORY);
        // Newest first: the panel prints row 1 as the timer that just went off.
        expect(kept.map((timer) => timer.label)).toEqual(['m6', 'm5', 'm4', 'm3', 'm2']);
    });

    /* ----------------------------------------------- the panel rack push */

    test('pushes the rack on create, ring and cancel', () => {
        const created = newTimer({ durationMs: 60000, label: 'pates' });
        expect(created.ok).toBe(true);
        // The device shows a live card the moment the timer exists.
        expect(mockBroadcast).toHaveBeenLastCalledWith({
            c: 'timers',
            v: [
                {
                    label: 'pates',
                    remainingMs: 60000,
                    durationMs: 60000,
                    done: false,
                },
            ],
        });

        jest.advanceTimersByTime(60000);
        // A ring is a done card: same label, no time left.
        expect(mockBroadcast).toHaveBeenLastCalledWith({
            c: 'timers',
            v: [
                {
                    label: 'pates',
                    remainingMs: 0,
                    durationMs: 60000,
                    done: true,
                },
            ],
        });

        newTimer({ durationMs: 60000, label: 'four' });
        cancelTimer('four');
        // The cancelled card is gone; the ring stays.
        expect(mockBroadcast).toHaveBeenLastCalledWith({
            c: 'timers',
            v: [
                {
                    label: 'pates',
                    remainingMs: 0,
                    durationMs: 60000,
                    done: true,
                },
            ],
        });
    });

    test('keeps the creation order and caps the rack', () => {
        for (let i = 0; i < PANEL_TIMERS_MAX + 2; i += 1) {
            newTimer({ durationMs: 60000 + i * 1000, label: `m${i}` });
        }

        const rack = panelTimers();
        expect(rack).toHaveLength(PANEL_TIMERS_MAX);
        expect(rack.map((card) => card.label)).toEqual([
            'm0',
            'm1',
            'm2',
            'm3',
            'm4',
            'm5',
        ]);
        expect(rack.every((card) => !card.done)).toBe(true);
    });

    test('interleaves a ring with the live timers in creation order', () => {
        newTimer({ durationMs: 60000, label: 'first' }); // created first
        jest.advanceTimersByTime(30000);
        newTimer({ durationMs: 60000, label: 'later' }); // created after it
        jest.advanceTimersByTime(30000); // 'first' rings here

        expect(panelTimers()).toEqual([
            { label: 'first', remainingMs: 0, durationMs: 60000, done: true },
            {
                label: 'later',
                remainingMs: 30000,
                durationMs: 60000,
                done: false,
            },
        ]);
    });

    test('sends the rack to a single device that just connected', () => {
        newTimer({ durationMs: 60000, label: 'pates' });
        mockSend.mockClear();

        pushTimersToEcho('192.168.1.10');

        expect(mockSend).toHaveBeenCalledWith('192.168.1.10', {
            c: 'timers',
            v: [
                {
                    label: 'pates',
                    remainingMs: 60000,
                    durationMs: 60000,
                    done: false,
                },
            ],
        });
    });
});
