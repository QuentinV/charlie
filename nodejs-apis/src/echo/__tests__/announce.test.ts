import { announce, speakToEcho } from '../announce';
import { connectedEchos } from '../listen';
import { tts } from '../../ai/tts';

jest.mock('../listen', () => ({ connectedEchos: {} }));
jest.mock('../logs', () => ({ logEcho: jest.fn(async () => undefined) }));
jest.mock('../../ai/tts', () => ({ tts: jest.fn() }));

const mockTts = tts as jest.MockedFunction<typeof tts>;

function fakeSocket() {
    return { send: jest.fn() } as any;
}

function pcm(bytes: number): ArrayBuffer {
    return new Uint8Array(bytes).buffer as ArrayBuffer;
}

/** The binary frames a socket received, in order. */
function binaryFrames(ws: any): Buffer[] {
    return ws.send.mock.calls
        .filter((call: any[]) => call[1]?.binary)
        .map((call: any[]) => call[0]);
}

describe('announce', () => {
    beforeEach(() => {
        mockTts.mockReset();
        mockTts.mockImplementation(async () => pcm(5));
    });

    afterEach(() => {
        for (const ip of Object.keys(connectedEchos)) delete connectedEchos[ip];
        jest.clearAllMocks();
    });

    test('frames the PCM, then asks for playback without a follow-up', async () => {
        const ws = fakeSocket();
        connectedEchos['192.168.1.20'] = ws;

        expect(await speakToEcho('192.168.1.20', 'Bonjour')).toBe(true);

        expect(binaryFrames(ws)).toHaveLength(1);
        const last = ws.send.mock.calls[ws.send.mock.calls.length - 1];
        expect(JSON.parse(last[0])).toEqual({
            c: 'playAudio',
            conversation: false,
        });
    });

    test('splits a long announcement into 8 KB chunks', async () => {
        mockTts.mockImplementation(async () => pcm(20000));
        const ws = fakeSocket();
        connectedEchos['192.168.1.20'] = ws;

        await speakToEcho('192.168.1.20', 'long');

        expect(binaryFrames(ws).map((frame) => frame.length)).toEqual([
            8192, 8192, 3616,
        ]);
    });

    test('does not talk to a device that is not connected', async () => {
        expect(await speakToEcho('192.168.1.99', 'Bonjour')).toBe(false);
        expect(mockTts).not.toHaveBeenCalled();
    });

    test('answers the echo that asked, not the whole house', async () => {
        const origin = fakeSocket();
        const other = fakeSocket();
        connectedEchos['192.168.1.20'] = origin;
        connectedEchos['192.168.1.21'] = other;

        expect(await announce('Ding !', { echoIp: '192.168.1.20' })).toBe(1);

        expect(origin.send).toHaveBeenCalled();
        expect(other.send).not.toHaveBeenCalled();
    });

    test('falls back to every connected echo when the origin is gone', async () => {
        const first = fakeSocket();
        const second = fakeSocket();
        connectedEchos['192.168.1.20'] = first;
        connectedEchos['192.168.1.21'] = second;

        expect(await announce('Ding !', { echoIp: '192.168.1.99' })).toBe(2);

        expect(first.send).toHaveBeenCalled();
        expect(second.send).toHaveBeenCalled();
    });

    test('returns 0 when nobody can hear it', async () => {
        expect(await announce('Ding !')).toBe(0);
        expect(mockTts).not.toHaveBeenCalled();
    });
});
