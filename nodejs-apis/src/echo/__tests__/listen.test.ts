/**
 * Pins the id -> live-socket resolution the device action route depends on.
 *
 * A device is addressed three ways at once: the **dashed** url id
 * (`aa-bb-cc-dd-ee-ff`, what the firmware builds and the routes receive), the
 * **colon** MAC (`aa:bb:cc:dd:ee:ff`, what `registerVersions` reports), and a
 * raw **ip**. `decodeEchoId()` only recognises the dashed form, so a colon MAC
 * fell through to the ip branch and `resolveConnectedIp()` never found the live
 * socket. This file is the regression guard for that map.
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
    cs: {},
}));

import { connectedEchos, ipByMac, resolveConnectedIp } from '../listen';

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
