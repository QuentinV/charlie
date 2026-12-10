/**
 * Write the router's training corpus to `train/dataset/`.
 *
 *   yarn router-dataset
 *
 * Three files, all derived from the TypeScript sources (never hand-edited):
 *
 *   * `train.jsonl`  — the corpus (`prompt` → `target`), deterministic;
 *   * `tools.json`   — the exact tool declarations the model must see, so the
 *                      trainer renders the same prompt the runtime sends;
 *   * `system.txt`   — the static instruction block. **Inference always sends it**
 *                      (`router.ts` puts `routerPrefix()` in a `system` message),
 *                      so training that omits it would teach the model to answer
 *                      without six lines of French rules it then meets for the
 *                      first time in production;
 *   * `eval.jsonl`   — the held-out matrix (readable by any tooling, and the
 *                      probe remains the authority on accuracy);
 *   * `manifest.json`— counts per action, the seed, and a hash of the schema.
 *
 * The corpus is regenerable: a diff in the output means a real change in the
 * vocabulary, the schema or the matrix — which is exactly what a review wants to
 * see.
 */
import fs from 'fs';
import path from 'path';
import {
    buildDataset,
    conflictingPrompts,
    datasetStats,
    toJsonl,
} from './dataset';
import { ROUTING_MATRIX } from './matrix';
import { ROUTER_ACTION_NAMES, routerTools } from './schema';
import { renderUserTurn, routerPrefix } from './window';

/** `train/dataset/` at the repository root (this script runs in nodejs-apis). */
const OUT = path.join(process.cwd(), '..', 'train', 'dataset');

function main(): void {
    const rows = buildDataset();
    const stats = datasetStats(rows);

    const conflicts = conflictingPrompts(rows);
    if (conflicts.length) {
        console.error(
            `[dataset] ${conflicts.length} prompt(s) with two different answers, refusing to write:`
        );
        for (const prompt of conflicts.slice(0, 5)) console.error(`  ${prompt}`);
        process.exitCode = 1;
        return;
    }

    const missing = ROUTER_ACTION_NAMES.filter((name) => !stats[name]);
    if (missing.length) {
        console.error(`[dataset] no example for: ${missing.join(', ')}`);
        process.exitCode = 1;
        return;
    }

    const tools = routerTools();
    const evalRows = ROUTING_MATRIX.map((entry) => ({
        id: entry.id,
        prompt: renderUserTurn(entry.window, entry.text),
        expect: entry.expect,
        ...(entry.expectAll ? { expectAll: entry.expectAll } : {}),
        ...(entry.args ? { args: entry.args } : {}),
        ...(entry.note ? { note: entry.note } : {}),
        ...(entry.pending ? { pending: true } : {}),
    }));

    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, 'train.jsonl'), toJsonl(rows));
    fs.writeFileSync(
        path.join(OUT, 'tools.json'),
        `${JSON.stringify(tools, null, 2)}\n`
    );
    // Verbatim: the trainer sends this exact string as the `system` message, the
    // same one `router.ts` sends, so no trailing newline is added here.
    fs.writeFileSync(path.join(OUT, 'system.txt'), routerPrefix());
    fs.writeFileSync(
        path.join(OUT, 'eval.jsonl'),
        `${evalRows.map((row) => JSON.stringify(row)).join('\n')}\n`
    );
    fs.writeFileSync(
        path.join(OUT, 'manifest.json'),
        `${JSON.stringify(
            {
                actions: ROUTER_ACTION_NAMES,
                rows: rows.length,
                perAction: Object.keys(stats)
                    .sort()
                    .reduce((prev, key) => ({ ...prev, [key]: stats[key] }), {}),
                origins: [...new Set(rows.map((row) => row.origin))].sort(),
                evalCases: evalRows.length,
                evalPending: evalRows.filter((row) => row.pending).length,
                // A change here invalidates every trained adapter.
                toolsHash: hash(JSON.stringify(tools)),
            },
            null,
            4
        )}\n`
    );

    console.log(`[dataset] ${rows.length} rows → ${OUT}`);
    for (const [action, count] of Object.entries(stats).sort()) {
        console.log(`  ${action.padEnd(18)} ${count}`);
    }
    console.log(
        `[dataset] eval: ${evalRows.length} cases (${
            evalRows.filter((row) => row.pending).length
        } pending)`
    );
}

/** Small stable hash (FNV-1a), enough to detect a schema change. */
function hash(text: string): string {
    let value = 0x811c9dc5;
    for (let index = 0; index < text.length; index++) {
        value ^= text.charCodeAt(index);
        value = Math.imul(value, 0x01000193) >>> 0;
    }
    return value.toString(16).padStart(8, '0');
}

main();