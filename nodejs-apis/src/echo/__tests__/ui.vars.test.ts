/**
 * Pins the `/ui/vars` contract the panel depends on: the device posts its batch
 * as a JSON body (`{paths:[…]}`) because a `?p=…&p=…` query string overflows the
 * request line, and GET keeps answering the same shape for manual calls and
 * older firmware.
 *
 * Mongo is replaced by a stub: `getUiRevision` answers `null` (rev 0) and the
 * timer paths are resolved in memory by `skills/timers`.
 */

let uuidCounter = 0;
// `uuid` ships ESM only, and the module graph under `echo/api.ts` imports it.
jest.mock('uuid', () => ({
    v4: () => `uuid-${++uuidCounter}`,
    v7: () => `uuid-${++uuidCounter}`,
}));

jest.mock('../../core/db', () => ({
    cs: { echoUi: { findOne: async () => null } },
}));

import routes from '../api';

const route = (routes as any)['echo/:id/ui/vars'];
const id = 'aa-bb-cc-dd-ee-ff';

const postVars = (body: any) =>
    route.post.handler({ params: { id }, query: {}, body, headers: {} });
const getVars = (query: any) =>
    route.get.handler({ params: { id }, query, body: {}, headers: {} });

describe('POST /api/echo/:id/ui/vars', () => {
    it('resolves a posted batch (`{paths:[…]}`), whole', async () => {
        const answer = await postVars({
            paths: ['external.timers.count', 'external.timers.name1'],
        });

        expect(answer.rev).toBe(0);
        expect(answer.values['external.timers.count']).toBe('0');
        expect(answer.values['external.timers.name1']).toBe('Aucun minuteur');
        expect(answer.missing).toEqual([]);
        expect(answer.unsupported).toEqual([]);
    });

    it('accepts the paths as a bare array too', async () => {
        const answer = await postVars(['external.timers.count']);
        expect(answer.values['external.timers.count']).toBe('0');
    });

    it('answers an empty batch without a request of its own', async () => {
        const answer = await postVars({ paths: [] });
        expect(answer).toEqual({ values: {}, missing: [], unsupported: [] });
    });

    it('accepts a POST without a body', async () => {
        const answer = await postVars(undefined);
        expect(answer).toEqual({ values: {}, missing: [], unsupported: [] });
    });
});

describe('GET /api/echo/:id/ui/vars', () => {
    it('resolves a `?p=a&p=b` list (manual calls, older firmware)', async () => {
        const answer = await getVars({
            p: ['external.timers.count', 'external.timers.name1'],
        });
        expect(answer.rev).toBe(0);
        expect(answer.values['external.timers.count']).toBe('0');
        expect(answer.values['external.timers.name1']).toBe('Aucun minuteur');
    });

    it('resolves a `?p=a,b` list', async () => {
        const answer = await getVars({
            p: 'external.timers.count,external.timers.name1',
        });
        expect(answer.values['external.timers.count']).toBe('0');
    });
});