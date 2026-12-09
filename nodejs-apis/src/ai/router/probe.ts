/**
 * Live probe of the action router against the running LLM router.
 *
 *   npx tsx src/ai/router/probe.ts [--dry] [--only <text>] [--min 0.9] [--verbose]
 *
 * This is how a model, a prompt or a schema change is re-validated (the vision
 * pipeline and the shopping restructurer have the same tool): the tests replay
 * captured answers, this one produces new ones from the real model and prints the
 * timings. It runs the routing matrix through the **production** decision path —
 * same window, same prompt, same parser, same guards (`decide()` in `router.ts`)
 * — but never dispatches, so no device is touched and no database is needed: a
 * bare `docker compose up llm` is enough.
 *
 * What it answers, in order of importance:
 *
 *   1. does the model pick the right action, including the `ask_llm` boundary and
 *      the "not a command" cases?
 *   2. is the static prefix really cached (the `cache` column is the proof: a
 *      turn that re-prefills the tool declarations costs seconds on 2 cores);
 *   3. how slow is a decision, warm? (`--dry` prints the matrix without a model.)
 *
 * This is the P1 gate of `router_plan.md`: run it with the **stock** model first —
 * if it already routes French acceptably, the fine-tune is a small delta, not a
 * project.
 */
import 'dotenv/config';
import { decide, routerModel } from './router';
import { ROUTING_MATRIX, RoutingCase, cookingSession } from './matrix';
import { ParsedCall } from './parse';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : undefined;
};

const DRY = flag('dry');
const VERBOSE = flag('verbose');
const ONLY = option('only');
const MIN = Number(option('min') ?? 0);

/** The session the guards check a cooking case against. */
function sessionOf(entry: RoutingCase) {
    if (entry.window.mode !== 'cooking') return undefined;
    return cookingSession(entry.window.step?.index ?? 0);
}

/** `timer{action:start,minutes:10}` — compact form of one emitted call. */
function render(call: ParsedCall): string {
    const params = Object.entries(call.args)
        .map(([key, value]) => `${key}:${String(value)}`)
        .join(',');
    return params ? `${call.name}{${params}}` : call.name;
}

interface Verdict {
    pass: boolean;
    /**
     * The **action** was right, whatever the arguments (measured separately: a
     * model that picks `timer` and gets the minutes wrong is a different problem
     * from one that answers `play_music`, and only the first is fixable with a
     * guard).
     */
    tool: boolean;
    got: string[];
    /** The action was right but a guard refused it — a guard bug, not a model one. */
    guardedOut: boolean;
    detail?: string;
}

/** Did the model answer what the matrix expects? */
function judge(
    entry: RoutingCase,
    calls: ParsedCall[],
    rejected: { reason: string }[]
): Verdict {
    const got = calls.map((call) => call.name);
    const first = got[0];

    if (entry.expectAll) {
        const pass =
            got.length === entry.expectAll.length &&
            got.every((name, index) => name === entry.expectAll[index]);
        return {
            pass,
            tool: first === entry.expectAll[0],
            got,
            guardedOut: !pass && got.length === 0 && rejected.length > 0,
            detail: `expected ${entry.expectAll.join(' + ')}`,
        };
    }

    const tool = entry.expect.includes(first ?? '');
    if (!tool) {
        return {
            pass: false,
            tool: false,
            got,
            guardedOut: got.length === 0 && rejected.length > 0,
            detail: `expected ${entry.expect.join('|')}${
                rejected.length ? ` (refused: ${rejected[0].reason})` : ''
            }`,
        };
    }

    // Expected arguments, compared as text so `30` and `'30'` agree.
    for (const [key, value] of Object.entries(entry.args ?? {})) {
        const actual = calls[0]?.args?.[key];
        if (String(actual) !== String(value)) {
            return {
                pass: false,
                tool: true,
                got,
                guardedOut: false,
                detail: `${entry.expect[0]}.${key} = ${String(value)} expected, got ${String(actual)}`,
            };
        }
    }

    return { pass: true, tool: true, got, guardedOut: false };
}

/** Model ids the router actually serves (empty when it is unreachable). */
async function servedModels(): Promise<string[]> {
    const host = process.env.LLM_HOST ?? 'llm:9308';
    try {
        const res = await fetch(`http://${host}/v1/models`);
        const body: any = await res.json();
        return (body?.data ?? []).map((model: any) => String(model.id));
    } catch {
        return [];
    }
}

function median(values: number[]): number {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values: number[], ratio: number): number {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))];
}

/** Print the matrix without a model (works offline, useful in review). */
function dryRun(cases: RoutingCase[]): void {
    console.log(
        `[probe] dry run - ${cases.length} cases, model ${routerModel()} (not called)`
    );
    for (const entry of cases) {
        const expected = entry.expectAll
            ? entry.expectAll.join(' + ')
            : entry.expect.join('|');
        console.log(
            `  ${entry.id.padEnd(24)} -> ${expected.padEnd(22)} "${entry.text}"`
        );
    }
    console.log('[probe] run without --dry to measure the model');
}

async function main(): Promise<void> {
    const cases = ONLY
        ? ROUTING_MATRIX.filter(
              (entry) => entry.id.includes(ONLY) || entry.text.includes(ONLY)
          )
        : ROUTING_MATRIX;

    if (!cases.length) {
        console.error(`[probe] no case matches --only ${ONLY}`);
        process.exitCode = 1;
        return;
    }

    if (DRY) {
        dryRun(cases);
        return;
    }

    const model = String(routerModel());
    console.log(`[probe] model ${model} — ${cases.length} cases`);

    const served = await servedModels();
    if (!served.length) {
        console.error(
            '[probe] the LLM router does not answer on /v1/models (LLM_HOST). Start it: docker compose up -d llm'
        );
        process.exitCode = 1;
        return;
    }
    if (!served.includes(model)) {
        console.error(
            `[probe] model "${model}" is not served. Served: ${served.join(', ')}.\n` +
                'Add it to MODELS (llm/Dockerfile or docker-compose.yml) and its [section] ' +
                'to llm/presets/charlie.ini, then restart the llm service.'
        );
        process.exitCode = 1;
        return;
    }

    const latencies: number[] = [];
    const failures: string[] = [];
    let passed = 0;
    let toolPassed = 0;
    let pending = 0;
    let guardedOut = 0;
    let cachedTokens = 0;
    let promptTokens = 0;

    for (const [index, entry] of cases.entries()) {
        const decision = await decide({
            text: entry.text,
            window: entry.window,
            session: sessionOf(entry),
        });

        if (decision.error) {
            console.error(`[probe] ${entry.id}: model error - ${decision.error}`);
            process.exitCode = 1;
            return;
        }

        // The first call pays the model load and the prefix prefill: it is
        // reported on its own, never averaged into the timings.
        if (index === 0) {
            console.log(
                `[probe] cold call ${decision.latencyMs} ms (model load + prefix prefill), excluded from the timings`
            );
        } else {
            latencies.push(decision.latencyMs);
            cachedTokens += decision.cachedTokens;
            promptTokens += decision.promptTokens;
        }

        const verdict = judge(entry, decision.calls, decision.rejected);
        if (entry.pending) pending++;
        else if (verdict.pass) passed++;
        if (verdict.tool) toolPassed++;
        if (!entry.pending) {
            if (verdict.guardedOut) guardedOut++;
            else if (!verdict.pass) failures.push(entry.id);
        }

        const mark = entry.pending
            ? 'PEND '
            : verdict.pass
              ? 'ok   '
              : verdict.guardedOut
                ? 'GARDE'
                : 'KO   ';
        const answered = decision.calls.map(render).join(' + ') || '(rien)';
        const cache = decision.promptTokens
            ? `${decision.cachedTokens}/${decision.promptTokens}`
            : '-';

        console.log(
            `  ${mark} ${entry.id.padEnd(22)} ${String(decision.latencyMs).padStart(5)} ms  cache ${cache.padEnd(12)} ${answered}`
        );

        if (!verdict.pass) {
            console.log(`         ${verdict.detail}`);
            console.log(
                `         raw: ${decision.raw.replace(/\n/g, ' ') || '(empty)'}`
            );
        }
        if (VERBOSE) {
            console.log(
                decision.prompt
                    .split('\n')
                    .map((line) => `         | ${line}`)
                    .join('\n')
            );
        }
    }

    const measured = cases.length - pending;
    const ratio = measured ? passed / measured : 0;
    const cacheRatio = promptTokens ? cachedTokens / promptTokens : 0;

    console.log('');
    console.log(
        `[probe] full match (action + args): ${passed}/${measured} (${(
            ratio * 100
        ).toFixed(1)} %)`
    );
    console.log(
        `[probe] action only: ${toolPassed}/${measured} — the gap is argument fidelity`
    );
    if (guardedOut) {
        console.log(
            `[probe] ${guardedOut} correct action(s) refused by a guard — a guard bug, not a model one`
        );
    }
    if (pending) {
        console.log(
            `[probe] ${pending} pending case(s) not counted (multi-intent: needs a model that closes its turn)`
        );
    }
    if (failures.length) console.log(`[probe] failed: ${failures.join(', ')}`);
    console.log(
        `[probe] warm latency: median ${median(latencies)} ms, p95 ${percentile(
            latencies,
            0.95
        )} ms`
    );
    console.log(
        `[probe] prefix cache: ${(cacheRatio * 100).toFixed(
            0
        )} % of the prompt tokens served from the KV cache`
    );
    if (cacheRatio > 0 && cacheRatio < 0.5) {
        console.log(
            '[probe] WARNING: most of the prompt is re-prefilled - the static prefix is not stable, or the model was just (re)loaded'
        );
    }

    if (MIN > 0) {
        const ok = ratio >= MIN;
        console.log(
            `[probe] gate ${(MIN * 100).toFixed(0)} % -> ${ok ? 'PASS' : 'FAIL'}`
        );
        if (!ok) process.exitCode = 1;
    }
}

void main().catch((e) => {
    console.error('[probe] failed:', e?.message ?? e);
    process.exitCode = 1;
});