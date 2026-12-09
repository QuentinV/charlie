import {
    ROUTING_MATRIX,
    cookingSession,
    cookingWindow,
} from './matrix';
import { ROUTER_ACTION_NAMES, findAction } from './schema';

/**
 * Coverage of the routing matrix.
 *
 * The matrix is what the probe measures the model against, so a gap here is a
 * gap in the measurement: an action nobody tests is an action that can ship
 * broken, and an expectation that names a tool the schema does not have makes
 * every run "fail" for the wrong reason.
 */
describe('ROUTING_MATRIX', () => {
    it('has unique ids and unique utterances', () => {
        const ids = ROUTING_MATRIX.map((entry) => entry.id);
        const texts = ROUTING_MATRIX.map((entry) => entry.text);

        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(texts).size).toBe(texts.length);
    });

    it('names only actions the schema declares', () => {
        for (const entry of ROUTING_MATRIX) {
            expect(entry.expect.length).toBeGreaterThan(0);
            for (const name of [...entry.expect, ...(entry.expectAll ?? [])]) {
                expect(ROUTER_ACTION_NAMES).toContain(name);
            }
        }
    });

    it('covers every action of the schema at least once', () => {
        const covered = new Set<string>();
        for (const entry of ROUTING_MATRIX) {
            for (const name of [...entry.expect, ...(entry.expectAll ?? [])]) {
                covered.add(name);
            }
        }

        const missing = ROUTER_ACTION_NAMES.filter((name) => !covered.has(name));
        expect(missing).toEqual([]);
    });

    it('only checks arguments the action really declares', () => {
        for (const entry of ROUTING_MATRIX) {
            if (!entry.args) continue;
            const action = findAction(entry.expect[0]);
            const declared = Object.keys(action?.params ?? {});
            for (const key of Object.keys(entry.args)) {
                expect(declared).toContain(key);
            }
        }
    });

    it('gives a multi-intent case an ordered expectation', () => {
        for (const entry of ROUTING_MATRIX) {
            if (!entry.expectAll) continue;
            expect(entry.expectAll[0]).toBe(entry.expect[0]);
            expect(entry.expectAll.length).toBeGreaterThan(1);
            expect(entry.note).toBeTruthy();
        }
    });

    it('always explains a boundary case', () => {
        for (const entry of ROUTING_MATRIX) {
            if (entry.expect[0] === 'none' || entry.expect[0] === 'ask_llm') {
                expect(entry.note).toBeTruthy();
            }
        }
    });

    it('keeps the cooking cases inside their recipe', () => {
        const window = cookingWindow(0);
        expect(window.step?.index).toBe(0);
        expect(window.step?.current).toContain('oignons');

        const session = cookingSession(0);
        expect(session.steps).toHaveLength(4);
        expect(session.ingredients.map((item) => item.name)).toContain('oignons');

        // Every cooking case must point at a step that exists, or the guards
        // would refuse the call for a reason the model cannot control.
        for (const entry of ROUTING_MATRIX) {
            if (entry.window.mode !== 'cooking') continue;
            const index = entry.window.step?.index ?? 0;
            expect(index).toBeGreaterThanOrEqual(0);
            expect(index).toBeLessThan(session.steps.length);
        }
    });
});