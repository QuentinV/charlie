import {
    clampDuration,
    formatDuration,
    MAX_TIMER_MS,
    requestedMs,
    spokenTimer,
} from '../service.logic';

describe('requestedMs', () => {
    test('converts the NLU slots to milliseconds', () => {
        expect(requestedMs({ timeUnit: 'sec', number: '45' })).toBe(45000);
        expect(requestedMs({ timeUnit: 'min', number: '5' })).toBe(300000);
        expect(requestedMs({ timeUnit: 'hour', number: '2' })).toBe(7200000);
    });

    test('accepts a decimal amount', () => {
        expect(requestedMs({ timeUnit: 'min', number: '1,5' })).toBe(90000);
    });

    test('is undefined without a usable amount or unit', () => {
        expect(requestedMs()).toBeUndefined();
        expect(requestedMs({ number: '5' })).toBeUndefined();
        expect(requestedMs({ timeUnit: 'min' })).toBeUndefined();
        expect(requestedMs({ timeUnit: 'min', number: '0' })).toBeUndefined();
        expect(requestedMs({ timeUnit: 'min', number: '-2' })).toBeUndefined();
        expect(
            requestedMs({ timeUnit: 'fortnight', number: '1' })
        ).toBeUndefined();
    });

    test('is left unclamped, so a too-long request stays visible', () => {
        expect(requestedMs({ timeUnit: 'hour', number: '30' })).toBeGreaterThan(
            MAX_TIMER_MS
        );
    });
});

describe('clampDuration', () => {
    test('caps at the ceiling', () => {
        expect(clampDuration(5000, 1000)).toBe(1000);
        expect(clampDuration(500, 1000)).toBe(500);
    });

    test('rejects a non-positive or unknown duration', () => {
        expect(clampDuration(undefined)).toBeUndefined();
        expect(clampDuration(0)).toBeUndefined();
        expect(clampDuration(-1)).toBeUndefined();
        expect(clampDuration(Number.NaN)).toBeUndefined();
    });
});

describe('formatDuration', () => {
    test('says the units and their plural', () => {
        expect(formatDuration(1000)).toBe('1 seconde');
        expect(formatDuration(45000)).toBe('45 secondes');
        expect(formatDuration(60000)).toBe('1 minute');
        expect(formatDuration(300000)).toBe('5 minutes');
        expect(formatDuration(3600000)).toBe('1 heure');
        expect(formatDuration(7200000)).toBe('2 heures');
    });

    test('joins two units with "et" and three with a comma', () => {
        expect(formatDuration(5400000)).toBe('1 heure et 30 minutes');
        expect(formatDuration(3725000)).toBe(
            '1 heure, 2 minutes et 5 secondes'
        );
    });

    test('never speaks a negative duration', () => {
        expect(formatDuration(-500)).toBe('0 seconde');
    });
});

describe('spokenTimer', () => {
    test('names the timer when it has a label', () => {
        expect(spokenTimer(300000, 'pates')).toBe('5 minutes pour pates');
        expect(spokenTimer(300000)).toBe('5 minutes');
    });
});
