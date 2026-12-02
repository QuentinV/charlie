import { loadDevice, resolveDeviceProperty } from '../screensUpdates';
import { clockOf, parseDeviceVarPath, resolveVars } from './vars';
import { openSession, resetCookForTest } from '../cook/session';

jest.mock('../screensUpdates', () => ({
    loadDevice: jest.fn(),
    resolveDeviceProperty: jest.fn(),
}));

jest.mock('../../skills/timers/service', () => ({
    listTimers: jest.fn(() => []),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const timers = require('../../skills/timers/service').listTimers as jest.Mock;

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
        resetCookForTest();
    });

    it('formats a countdown the way the panel prints it', () => {
        expect(clockOf(272000)).toBe('4:32');
        expect(clockOf(0)).toBe('0:00');
        expect(clockOf(3723000)).toBe('1:02:03');
    });

    it('prints the live timers as ready-to-use text', async () => {
        timers.mockReturnValue([
            { id: '1', label: 'Pates', remainingMs: 272000 },
            { id: '2', remainingMs: 3723000 },
        ] as any[]);

        const result = await resolveVars([
            'external.timers.summary',
            'external.timers.lines',
            'external.timers.count',
        ]);
        expect(result.values['external.timers.summary']).toBe(
            'Pates 4:32 · Minuteur 1:02:03'
        );
        expect(result.values['external.timers.lines']).toBe(
            'Pates 4:32\nMinuteur 1:02:03'
        );
        expect(result.values['external.timers.count']).toBe('2');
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
