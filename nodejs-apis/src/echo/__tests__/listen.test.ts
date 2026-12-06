/**
 * Pins the id -> live-socket resolution the `uiReload` wake depends on.
 *
 * A device is addressed three ways at once: the **dashed** url id
 * (`aa-bb-cc-dd-ee-ff`, what the firmware builds and the routes receive), the
 * **colon** MAC (`aa:bb:cc:dd:ee:ff`, what `registerVersions` reports and what
 * `publishUiBundle` keys a bundle by), and a raw **ip**. `decodeEchoId()` only
 * recognises the dashed form, so a colon MAC fell through to the ip branch,
 * and `connectedEchos` is keyed by ip, so `notifyUiReload()` answered `false`
 * for every device. The panel then only ever saw a new revision on its 30 s
 * poll (`logs: "(no uiReload: device not connected)"`), which is what this file
 * is the regression guard for.
 *
 * Mongo is replaced by a stub: nothing here touches a document.
 */

let uuidCounter = 0;
// `uuid` ships ESM only, and the module graph under `echo/listen.ts` imports it.
jest.mock('uuid', () => ({
    v4: () => `uuid-${++uuidCounter}`,
    v7: () => `uuid-${++uuidCounter}`,
}));

jest.mock('../../core/db', () => ({
    cs: { echoUi: { findOne: async () => null } },
}));

import { connectedEchos, ipByMac, resolveConnectedIp } from '../listen';
import { notifyUiReload, UI_RELOAD_COMMAND } from '../ui/notify';

const MAC = 'aa:bb:cc:dd:ee:ff';
const MAC_ID = 'aa-bb-cc-dd-ee-ff';
const IP = '192.168.1.42';

function fakeSocket(): any {
    return { send: jest.fn() };
}

/** What the `versions` message writes on connect: mac -> ip and ip -> socket. */
function connect(mac: string, ip: string): any {
    const socket = fakeSocket();
    ipByMac[mac] = ip;
    connectedEchos[ip] = socket;
    return socket;
}

afterEach(() => {
    for (const mac of Object.keys(ipByMac)) delete ipByMac[mac];
    for (const ip of Object.keys(connectedEchos)) delete connectedEchos[ip];
    jest.clearAllMocks();
});

describe('resolveConnectedIp', () => {
    beforeEach(() => {
        connect(MAC, IP);
    });

    test('resolves the dashed url id the routes receive', () => {
        expect(resolveConnectedIp(MAC_ID)).toBe(IP);
    });

    test('resolves the colon MAC the store and the notifier use', () => {
        expect(resolveConnectedIp(MAC)).toBe(IP);
        expect(resolveConnectedIp('AA:BB:CC:DD:EE:FF')).toBe(IP);
    });

    test('still resolves a raw ip, in both of its spellings', () => {
        expect(resolveConnectedIp(IP)).toBe(IP);
        expect(resolveConnectedIp('192-168-1-42')).toBe(IP);
    });

    test('an unknown device resolves to nothing', () => {
        expect(resolveConnectedIp('11-22-33-44-55-66')).toBeUndefined();
        expect(resolveConnectedIp('11:22:33:44:55:66')).toBeUndefined();
        expect(resolveConnectedIp(undefined)).toBeFalsy();
    });
});

describe('notifyUiReload', () => {
    test('wakes the device behind its colon MAC', () => {
        const socket = connect(MAC, IP);

        expect(notifyUiReload(MAC)).toBe(true);

        expect(socket.send).toHaveBeenCalledTimes(1);
        expect(JSON.parse(socket.send.mock.calls[0][0])).toEqual({
            c: UI_RELOAD_COMMAND,
        });
    });

    test('wakes it through the dashed url id too', () => {
        const socket = connect(MAC, IP);

        expect(notifyUiReload(MAC_ID)).toBe(true);

        expect(socket.send).toHaveBeenCalledTimes(1);
    });

    test('answers false when the device is not on the socket', () => {
        expect(notifyUiReload(MAC)).toBe(false);
        expect(notifyUiReload(undefined)).toBe(false);
    });
});
