import { loadDevice, resolveDeviceProperty } from '../dashboard/screensUpdates';
import { clockHms, clockOf, parseDeviceVarPath, resolveVars, timerValues } from './vars';
import { openSession, resetCookForTest } from '../cook/session';
import { renderCookBundle } from './templates/cook';

jest.mock('../dashboard/screensUpdates', () => ({
    loadDevice: jest.fn(),
    resolveDeviceProperty: jest.fn(),
}));

jest.mock('../../skills/timers/service', () => ({
    listTimers: jest.fn(() => []),
    lastFinishedTimers: jest.fn(() => []),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const timers = require('../../skills/timers/service').listTimers as jest.Mock;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const finished = require('../../skills/timers/service').lastFinishedTimers as jest.Mock;

const load = loadDevice as unknown as jest.Mock;
const resolve = resolveDeviceProperty as unknown as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
});

describe('parseDeviceVarPath', () => {
    it('splits a device variable into name and path', () => {
        expect(parseDeviceVarPath('external.devices.Chambre.state')).toEqual({
            name: 'Chambre',
            path: 'state',
        });
    });

    it('keeps dots inside the property path', () => {
        expect(
            parseDeviceVarPath('external.devices.Salon.sensors.temperature')
        ).toEqual({ name: 'Salon', path: 'sensors.temperature' });
    });

    it('rejects anything outside the devices namespace', () => {
        expect(parseDeviceVarPath('core.sensors.temperature')).toBeNull();
        expect(parseDeviceVarPath('external.weather.outside')).toBeNull();
        expect(parseDeviceVarPath('external.devices.Chambre')).toBeNull();
    });
});

describe('resolveVars', () => {
    it('prints resolved device values as strings', async () => {
        load.mockResolvedValue({ device: {}, at: Date.now() });
        resolve.mockImplementation((_entry: any, path: string) =>
            path === 'state' ? 'on' : undefined
        );

        const result = await resolveVars(['external.devices.Chambre.state']);
        expect(result.values).toEqual({ 'external.devices.Chambre.state': 'on' });
        expect(result.missing).toEqual([]);
        expect(result.unsupported).toEqual([]);
    });

    it('reports unknown devices as missing without failing the batch', async () => {
        load.mockResolvedValue(null);
        resolve.mockReturnValue(undefined);

        const result = await resolveVars([
            'external.devices.Unknown.state',
            'core.sensors.temperature',
        ]);
        expect(result.values).toEqual({});
        expect(result.missing).toEqual(['external.devices.Unknown.state']);
        expect(result.unsupported).toEqual(['core.sensors.temperature']);
    });

    it('formats numbers and booleans as text', async () => {
        load.mockResolvedValue({ device: {}, at: Date.now() });
        resolve.mockImplementation((_entry: any, path: string) => {
            if (path === 'temperature') return 21.5;
            if (path === 'on') return true;
            return undefined;
        });

        const result = await resolveVars([
            'external.devices.Salon.temperature',
            'external.devices.Salon.on',
        ]);
        expect(result.values['external.devices.Salon.temperature']).toBe('21.5');
        expect(result.values['external.devices.Salon.on']).toBe('true');
    });

    it('deduplicates repeated paths', async () => {
        load.mockResolvedValue({ device: {}, at: Date.now() });
        resolve.mockReturnValue('on');

        await resolveVars([
            'external.devices.Chambre.state',
            'external.devices.Chambre.state',
        ]);
        expect(load).toHaveBeenCalledTimes(1);
    });
});

describe('timer and cook variables', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        timers.mockReturnValue([]);
        finished.mockReturnValue([]);
        resetCookForTest();
    });

    it('formats a countdown as a fixed HH:MM:SS card', () => {
        expect(clockHms(272000)).toBe('00:04:32');
        expect(clockHms(0)).toBe('00:00:00');
        expect(clockHms(3723000)).toBe('01:02:03');
        // A countdown never prints below zero, whatever the clock did.
        expect(clockHms(-4000)).toBe('00:00:00');

        // The one-line form of the 3.5" panel stays as short as it can.
        expect(clockOf(272000)).toBe('4:32');
        expect(clockOf(3723000)).toBe('1:02:03');
    });

    it('prints the live cards, a time over a name', async () => {
        timers.mockReturnValue([
            { id: '1', label: 'Pates', remainingMs: 272000 },
            { id: '2', remainingMs: 3723000 },
        ] as any[]);

        const result = await resolveVars([
            'external.timers.summary',
            'external.timers.time1',
            'external.timers.name1',
            'external.timers.time2',
            'external.timers.name2',
            'external.timers.count',
        ]);
        expect(result.values['external.timers.summary']).toBe(
            'Pates 4:32 · Minuteur 1:02:03'
        );
        expect(result.values['external.timers.time1']).toBe('00:04:32');
        expect(result.values['external.timers.name1']).toBe('Pates');
        expect(result.values['external.timers.time2']).toBe('01:02:03');
        // An unnamed live timer is named "Minuteur": the card has no other name.
        expect(result.values['external.timers.name2']).toBe('Minuteur');
        expect(result.values['external.timers.count']).toBe('2');
    });

    it('keeps every card of the rack printed, unused slots included', async () => {
        timers.mockReturnValue([{ id: '1', label: 'Pates', remainingMs: 272000 }] as any[]);

        const result = await resolveVars([
            'external.timers.time1',
            'external.timers.name1',
            'external.timers.time2',
            'external.timers.name2',
            'external.timers.time3',
            'external.timers.doneTime1',
            'external.timers.doneName1',
        ]);
        expect(result.values['external.timers.time1']).toBe('00:04:32');
        expect(result.values['external.timers.name1']).toBe('Pates');
        // An unused slot still prints a time, so the rack never reflows, but its
        // name is empty and the card draws nothing but "00:00:00".
        expect(result.values['external.timers.time2']).toBe('00:00:00');
        expect(result.values['external.timers.name2']).toBe('');
        expect(result.values['external.timers.time3']).toBe('00:00:00');
        expect(result.values['external.timers.doneTime1']).toBe('00:00:00');
        expect(result.values['external.timers.doneName1']).toBe('');
    });

    it('says so once when nothing is cooking and nothing rang', async () => {
        const result = await resolveVars([
            'external.timers.name1',
            'external.timers.time1',
            'external.timers.summary',
        ]);
        expect(result.values['external.timers.name1']).toBe('Aucun minuteur');
        expect(result.values['external.timers.time1']).toBe('00:00:00');
        // The one-line form of the 3.5" panel only ever carries live timers.
        expect(result.values['external.timers.summary']).toBe('');
    });

    it('prints what rang, most recent first, as what it was set for', async () => {
        finished.mockReturnValue([
            { label: 'Pates', durationMs: 600000, firedAt: Date.now() },
            { durationMs: 90000, firedAt: Date.now() - 60000 },
        ]);

        const result = await resolveVars([
            'external.timers.doneTime1',
            'external.timers.doneName1',
            'external.timers.doneTime2',
            'external.timers.doneName2',
            'external.timers.doneTime3',
        ]);
        expect(result.values['external.timers.doneTime1']).toBe('00:10:00');
        expect(result.values['external.timers.doneName1']).toBe('Pates');
        // An unnamed ring is named after its delay: the card had nothing else.
        expect(result.values['external.timers.doneTime2']).toBe('00:01:30');
        expect(result.values['external.timers.doneName2']).toBe('Minuteur 1 min');
        expect(result.values['external.timers.doneTime3']).toBe('00:00:00');
    });

    it('resolves exactly the timer rows the cook page declares', async () => {
        // The template and the resolver cannot import each other (the cooking
        // session already imports the template), so the paths are the contract:
        // a variable the page binds must resolve, and nothing else.
        const bundle = renderCookBundle({ recipes: [] });
        const bound = Object.keys(bundle.vars)
            .filter((path) => path.startsWith('external.timers.'))
            .sort();
        expect(Object.keys(timerValues()).sort()).toEqual(bound);
    });

    it('says so when nothing is cooking', async () => {
        const result = await resolveVars([
            'external.cook.title',
            'external.cook.progress',
        ]);
        expect(result.values['external.cook.title']).toBe('Aucune recette en cours');
        expect(result.values['external.cook.progress']).toBe('');
    });

    it('reports the session of the device that asked, and only that one', async () => {
        openSession('AA-BB-CC-DD-EE-FF', {
            _id: 'r1',
            summary: '',
            recipe: {
                title: 'Gratin',
                steps: ['a', 'b', 'c'],
                ingredients: [],
                prepTimeS: 0,
                cookTimeS: 0,
            },
        } as any);

        const mine = await resolveVars(
            ['external.cook.title', 'external.cook.progress'],
            { mac: 'aa:bb:cc:dd:ee:ff' }
        );
        expect(mine.values['external.cook.title']).toBe('Gratin');
        expect(mine.values['external.cook.progress']).toBe('1/3');

        const other = await resolveVars(['external.cook.title'], {
            mac: '11:22:33:44:55:66',
        });
        expect(other.values['external.cook.title']).toBe('Aucune recette en cours');
    });

    it('reports a timer path it cannot resolve', async () => {
        const result = await resolveVars(['external.timers.nope']);
        expect(result.unsupported).toEqual(['external.timers.nope']);
    });
});
