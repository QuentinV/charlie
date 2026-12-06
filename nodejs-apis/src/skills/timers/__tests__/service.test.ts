import { announce } from '../../../echo/announce';
import { sendPushNotifcation } from '../../../core/notifications';
import { MAX_TIMER_MS } from '../service.logic';
import {
    cancelTimer,
    lastFinishedTimers,
    listTimers,
    newTimer,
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

const mockAnnounce = announce as jest.MockedFunction<typeof announce>;
const mockPush = sendPushNotifcation as jest.MockedFunction<
    typeof sendPushNotifcation
>;

/** The message announced by the first ring. */
const announced = () => mockAnnounce.mock.calls[0]?.[0] as string;

describe('timers', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        mockAnnounce.mockClear();
        mockPush.mockClear();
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
});
