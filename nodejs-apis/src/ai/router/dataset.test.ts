import {
    buildDataset,
    conflictingPrompts,
    datasetStats,
    makeRow,
    renderTarget,
    toJsonl,
} from './dataset';
import { parseFunctionCalls } from './parse';
import { guardCalls } from './guards';
import { ROUTER_ACTION_NAMES } from './schema';
import { cookingSession } from './matrix';

/**
 * The dataset's invariants.
 *
 * These are not style checks: a row whose target the guards refuse would train
 * the model to emit a call we then drop, and a row whose target the parser
 * cannot read would train it to emit noise. Both are silent failures at training
 * time and obvious failures at inference time, months later — so they are
 * checked here, on every run, without a GPU.
 */
const ROWS = buildDataset();

/** The utterance of a rendered prompt (`renderUserTurn` puts it last). */
function utteranceOf(prompt: string): string {
    const line = prompt.split('\n').find((item) => item.startsWith('UTILISATEUR: '));
    return (line ?? '').slice('UTILISATEUR: '.length);
}

/** The live session a cooking row's guards expect. */
function sessionOf(prompt: string) {
    const header = prompt.split('\n')[0] ?? '';
    if (!header.includes('MODE=cooking')) return undefined;
    const match = /ETAPE=(\d+)\//.exec(header);
    return cookingSession(match ? Number(match[1]) - 1 : 0);
}

describe('renderTarget', () => {
    it('round-trips through the parser, escapes and all', () => {
        const call = {
            name: 'device_command',
            args: {
                room: 'la cuisine, près du four',
                device: 'lampe: 2ème',
                level: 30,
                plural: true,
            },
        };

        const parsed = parseFunctionCalls(renderTarget(call));

        expect(parsed.dropped).toBe(0);
        expect(parsed.calls).toEqual([{ name: 'device_command', args: call.args }]);
    });

    it('renders numbers and booleans bare and strings escaped', () => {
        const target = renderTarget({
            name: 'timer',
            args: { action: 'start', minutes: 8 },
        });

        expect(target).toContain('minutes:8');
        expect(target).toContain('action:<escape>start<escape>');
        expect(target.endsWith('<end_function_call><end_of_turn>')).toBe(true);
    });

    it('is byte-stable for the same call', () => {
        const call = { name: 'timer', args: { action: 'list' } };
        expect(renderTarget(call)).toBe(renderTarget(call));
    });
});

describe('buildDataset', () => {
    it('produces a corpus worth training on', () => {
        expect(ROWS.length).toBeGreaterThan(400);
    });

    it('covers every action of the schema', () => {
        const stats = datasetStats(ROWS);
        const missing = ROUTER_ACTION_NAMES.filter((name) => !stats[name]);
        expect(missing).toEqual([]);
    });

    it('uses no action the schema does not declare', () => {
        for (const row of ROWS) expect(ROUTER_ACTION_NAMES).toContain(row.action);
    });

    it('is deterministic', () => {
        const again = buildDataset();
        expect(again.map((row) => row.target)).toEqual(ROWS.map((row) => row.target));
    });

    it('never gives two answers to the same prompt', () => {
        expect(conflictingPrompts(ROWS).slice(0, 5)).toEqual([]);
    });

    it('closes every turn with <end_of_turn>', () => {
        const offenders = ROWS.filter((row) => !row.target.endsWith('<end_of_turn>'));
        expect(offenders.map((row) => row.action).slice(0, 5)).toEqual([]);
    });

    it('emits exactly one call per row', () => {
        for (const row of ROWS) {
            const parsed = parseFunctionCalls(row.target);
            expect(parsed.calls).toHaveLength(1);
            expect(parsed.calls[0].name).toBe(row.action);
        }
    });

    it('writes JSONL, one row per line', () => {
        const lines = toJsonl(ROWS.slice(0, 3)).trim().split('\n');

        expect(lines).toHaveLength(3);
        expect(JSON.parse(lines[0]).prompt).toContain('UTILISATEUR: ');
    });

    it('carries the window state the model must read', () => {
        expect(ROWS.filter((row) => row.prompt.includes('MODE=cooking')).length).toBeGreaterThan(20);
        expect(ROWS.filter((row) => row.prompt.includes('MODE=browsing')).length).toBeGreaterThan(20);
        expect(ROWS.some((row) => row.prompt.includes('APPAREIL=echo-cook'))).toBe(true);
        expect(ROWS.some((row) => row.prompt.includes('APPAREIL=speaker'))).toBe(true);
    });

    it('keeps the numbers of a request in its own sentence', () => {
        // The guards refuse a number nobody said; a corpus that forgot it would
        // train the model to answer nothing on every timer request.
        const timer = ROWS.find(
            (row) => row.action === 'timer' && row.target.includes('minutes:8')
        );
        expect(timer).toBeDefined();
        expect(utteranceOf(timer!.prompt)).toMatch(/8|huit/i);
    });

    /** The invariant that matters: the model must learn what we will accept. */
    it('is accepted by the guards, with the expected action', () => {
        const refused: string[] = [];

        for (const row of ROWS) {
            const parsed = parseFunctionCalls(row.target);
            const guard = guardCalls(parsed.calls, {
                text: utteranceOf(row.prompt),
                session: sessionOf(row.prompt),
            });

            if (guard.rejected.length || guard.accepted.length !== 1) {
                refused.push(
                    `${row.origin} "${utteranceOf(row.prompt)}" -> ${
                        guard.rejected[0]?.reason ?? 'nothing accepted'
                    }`
                );
                continue;
            }
            if (guard.accepted[0].name !== row.action) {
                refused.push(`${row.origin} "${utteranceOf(row.prompt)}" -> wrong action`);
            }
        }

        expect(refused.slice(0, 10)).toEqual([]);
    });

    it('keeps the guard-coerced arguments identical to the trained ones', () => {
        // A guard rewriting an argument would mean the corpus teaches a value we
        // then change behind the model's back (a step index, an empty summary…).
        const rewritten: string[] = [];

        for (const row of ROWS) {
            const parsed = parseFunctionCalls(row.target);
            const guard = guardCalls(parsed.calls, {
                text: utteranceOf(row.prompt),
                session: sessionOf(row.prompt),
            });
            if (!guard.accepted.length) continue;

            const trained = JSON.stringify(parsed.calls[0].args);
            const accepted = JSON.stringify(guard.accepted[0].args);
            if (trained !== accepted) {
                rewritten.push(`${row.origin} ${trained} -> ${accepted}`);
            }
        }

        expect(rewritten.slice(0, 5)).toEqual([]);
    });

    it('exposes the builder for one row', () => {
        const row = makeRow(
            'bonjour',
            { name: 'social', args: { kind: 'greet' } },
            { device: 'speaker', mode: 'browsing' },
            'test'
        );

        expect(row.prompt.endsWith('UTILISATEUR: bonjour')).toBe(true);
        expect(row.target).toContain('call:social{kind:<escape>greet<escape>}');
    });
});