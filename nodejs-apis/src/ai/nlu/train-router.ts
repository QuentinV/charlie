/**
 * Offline trainer for the workspace router (`router.ts`).
 *
 * Reads the French corpus (`nlu-corpus-fr.md`) — each line is an utterance and
 * the intent it should match — maps the intent to its conversation workspace
 * (`WORKSPACE_BY_INTENT`), trains a multinomial Naive Bayes over the hashed
 * features (`router.features.ts`) and writes `workspace.model.json`.
 *
 *   npx tsx src/ai/nlu/train-router.ts [corpus-path]
 *
 * It prints a held-out evaluation (accuracy + confusion) so the model ships on
 * numbers, not on faith. Merge the activity log in later, once the house has
 * run: `[nlu] Find intent` records (text, intent) pairs the same way.
 */
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE_BY_INTENT } from '../memory.logic';
import { ROUTER_VOCAB, routerFeatures } from './router.features';
import { classifyWithModel, RouterModel } from './router';

const CORPUS = process.argv[2] ?? path.join('..', 'nlu-corpus-fr.md');
const OUTPUT = './src/ai/nlu/workspace.model.json';

/** Corpus-only intent names that are still workspace intents (agent tools). */
const EXTRA_WORKSPACE_INTENTS: Record<string, string> = {
    'manage-shopping-list': 'shopping',
    'search-music': 'media',
    'control-music': 'media',
    'list-recipes': 'recipes',
    'read-recipe': 'recipes',
    'save-recipe': 'recipes',
    'use-recipe': 'recipes',
    'set-timer': 'timers',
    'list-timers': 'timers',
    'cancel-timer': 'timers',
};

const TAGS = /^(?:✅|🟡|⚪|⛔)\s*/;
const INTENT_NAME = /^[a-z][a-z0-9-]*$/i;

interface Sample {
    text: string;
    workspace: string;
}

/** One corpus line → a (text, workspace) pair, or undefined when it is prose. */
function parseLine(line: string): Sample | undefined {
    const match = line.match(/^-\s+(.+?)\s+→\s+(.*)$/);
    if (!match) return undefined;

    const text = match[1].replace(/[`*]/g, '').trim();
    const right = match[2].trim();
    // `⛔` is "do not do this": never train on it.
    if (!text || right.startsWith('⛔')) return undefined;

    const rest = right.replace(TAGS, '').trim();
    // `agent:save-recipe` / `` `turnOnDevice` `` → the intent name.
    const token = (rest.split(/[\s{]/)[0] ?? '').replace(/`/g, '');
    const intent = token.includes(':') ? token.split(':').pop()! : token;
    if (!INTENT_NAME.test(intent)) return undefined;

    const workspace =
        WORKSPACE_BY_INTENT[intent] ??
        EXTRA_WORKSPACE_INTENTS[intent] ??
        'none';
    return { text, workspace };
}

function readSamples(): Sample[] {
    const raw = fs.readFileSync(CORPUS, 'utf8');
    const samples: Sample[] = [];
    for (const line of raw.split(/\r?\n/)) {
        const sample = parseLine(line);
        if (sample) samples.push(sample);
    }
    return samples;
}

/** Multinomial Naive Bayes with add-one smoothing and hapax pruning. */
function train(samples: Sample[]): RouterModel {
    const classes = [...new Set(samples.map((s) => s.workspace))].sort();
    const index = new Map(classes.map((c, i) => [c, i]));
    const C = classes.length;

    const total = new Array<number>(C).fill(0);
    const featureCounts = new Map<number, number[]>();

    for (const sample of samples) {
        const c = index.get(sample.workspace) as number;
        for (const id of routerFeatures(sample.text)) {
            let row = featureCounts.get(id);
            if (!row) {
                row = new Array<number>(C).fill(0);
                featureCounts.set(id, row);
            }
            row[c] += 1;
            total[c] += 1;
        }
    }

    // Uniform priors: the corpus is heavily imbalanced (thousands of "none"
    // lines) and an empirical prior drowns the rare workspaces (timers,
    // cooking) under the majority class. A router wants balance, not the
    // corpus's own distribution.
    const prior = classes.map(() => -Math.log(classes.length));
    const denom = total.map((t) => t + ROUTER_VOCAB);
    const unknown = denom.map((d) => Math.log(1 / d));

    const round = (x: number) => Math.round(x * 10000) / 10000;
    const weights: Record<string, number[]> = {};
    for (const [id, row] of featureCounts) {
        // A feature seen once carries no evidence and costs bytes.
        if (row.reduce((a, b) => a + b, 0) < 2) continue;
        weights[String(id)] = row.map((n, c) =>
            round(Math.log((n + 1) / denom[c]))
        );
    }

    return {
        version: 1,
        vocab: ROUTER_VOCAB,
        classes,
        prior: prior.map(round),
        weights,
        unknown: unknown.map(round),
    };
}

/** Held-out accuracy + confusion, printed so the model is not shipped blindly. */
function evaluate(samples: Sample[]): void {
    const trainSet = samples.filter((_, i) => i % 5 !== 0);
    const testSet = samples.filter((_, i) => i % 5 === 0);
    const model = train(trainSet);

    let correct = 0;
    const misses: Record<string, number> = {};
    for (const sample of testSet) {
        const guess = classifyWithModel(model, sample.text);
        const predicted = guess?.workspace ?? 'none';
        if (predicted === sample.workspace) correct += 1;
        else {
            const key = `${sample.workspace} → ${predicted}`;
            misses[key] = (misses[key] ?? 0) + 1;
        }
    }

    const accuracy = testSet.length ? correct / testSet.length : 0;
    console.log(
        `held-out: ${correct}/${testSet.length} (${(accuracy * 100).toFixed(1)}%)`
    );
    const top = Object.entries(misses)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12);
    for (const [key, count] of top) {
        console.log(`  ${String(count).padStart(4)}×  ${key}`);
    }
}

function main(): void {
    const samples = readSamples();
    if (!samples.length) {
        throw new Error(`no sample found in ${CORPUS}`);
    }

    const counts: Record<string, number> = {};
    for (const s of samples) {
        counts[s.workspace] = (counts[s.workspace] ?? 0) + 1;
    }
    console.log(
        `${samples.length} samples · ` +
            Object.entries(counts)
                .sort((a, b) => b[1] - a[1])
                .map(([c, n]) => `${c}:${n}`)
                .join(' ')
    );

    evaluate(samples);

    // Ship a model trained on everything.
    const model = train(samples);
    fs.writeFileSync(OUTPUT, JSON.stringify(model));
    console.log(
        `wrote ${OUTPUT} (${model.classes.length} classes, ${
            Object.keys(model.weights).length
        } features, ${(fs.statSync(OUTPUT).size / 1024).toFixed(0)} KB)`
    );
}

main();
