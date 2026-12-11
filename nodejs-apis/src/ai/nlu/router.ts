/**
 * The workspace router: a small Naive Bayes model that answers ONE question —
 * "which conversation workspace is this utterance about?" — when the
 * deterministic stages of the pipeline matched nothing.
 *
 * It does not reason and it does not extract: it only unlocks a workspace's
 * scoped intents (the focus, see `ai/flow.ts`), which still have to match the
 * sentence themselves. A wrong guess therefore adds candidates that do not
 * match — it cannot invent an action.
 *
 * The model is a committed JSON artifact (`workspace.model.json`), trained
 * offline by `train-router.ts` on the French corpus + the activity log. It is
 * tiny (a few hundred KB) and inference is a sparse sum: microseconds, no
 * network, no native dependency.
 */
import fs from 'node:fs';
import { ROUTER_VOCAB, routerFeatures } from './router.features';

/** The committed artifact, next to the vocabulary it was trained with. */
const MODEL_FILE = './src/ai/nlu/workspace.model.json';

export interface RouterModel {
    version: number;
    vocab: number;
    classes: string[];
    /** log P(class), one per class. */
    prior: number[];
    /** feature id (as a string) -> log P(feature | class), one per class. */
    weights: Record<string, number[]>;
    /** log P(feature | class) for a feature the training never saw. */
    unknown: number[];
}

export interface WorkspaceGuess {
    workspace: string;
    /** Normalised posterior of the winning class (0..1). */
    score: number;
    /** How far ahead of the runner-up it is (0..1). */
    margin: number;
}

/** Below this posterior, the guess is not trusted. */
export const ROUTER_MIN_SCORE = 0.6;
/** Below this lead over the runner-up, the guess is not trusted. */
export const ROUTER_MIN_MARGIN = 0.15;

/** `undefined` = not loaded yet, `null` = no usable model. */
let cached: RouterModel | null | undefined;

/** Load the committed model, or undefined when there is none (fail-open). */
export function loadRouterModel(): RouterModel | undefined {
    if (cached !== undefined) return cached ?? undefined;
    try {
        const raw = fs.readFileSync(MODEL_FILE, 'utf8');
        const model = JSON.parse(raw) as RouterModel;
        cached =
            model?.classes?.length && model.vocab === ROUTER_VOCAB
                ? model
                : null;
    } catch {
        cached = null;
    }
    return cached ?? undefined;
}

/** Drop the cache (tests). */
export function resetRouterForTest(): void {
    cached = undefined;
}

/** Softmax over the class scores, numerically stable. */
function softmax(scores: number[]): number[] {
    const max = Math.max(...scores);
    const exps = scores.map((s) => Math.exp(s - max));
    const sum = exps.reduce((a, b) => a + b, 0) || 1;
    return exps.map((e) => e / sum);
}

/** Classify with an explicit model (pure; used by the trainer and the tests). */
export function classifyWithModel(
    model: RouterModel,
    text: string
): WorkspaceGuess | undefined {
    const features = routerFeatures(text);
    if (!features.length || !model.classes.length) return undefined;

    const scores = [...model.prior];
    for (const id of features) {
        const weights = model.weights[String(id)] ?? model.unknown;
        for (let c = 0; c < scores.length; c++) {
            scores[c] += weights[c] ?? 0;
        }
    }

    const probs = softmax(scores);
    let best = 0;
    for (let c = 1; c < probs.length; c++) {
        if (probs[c] > probs[best]) best = c;
    }
    let second = -1;
    for (let c = 0; c < probs.length; c++) {
        if (c === best) continue;
        if (second < 0 || probs[c] > probs[second]) second = c;
    }

    const score = probs[best];
    const margin = second < 0 ? 1 : score - probs[second];
    return { workspace: model.classes[best], score, margin };
}

/**
 * The router's full decision, refusal included.
 *
 * `classifyWorkspace()` answers "which workspace?"; this answers "which
 * workspace, or why not?" — the reason a trace needs, because a silent refusal
 * is indistinguishable from a bug.
 */
export type RouterVerdict =
    | { accepted: true; workspace: string; score: number; margin: number }
    | {
          accepted: false;
          reason:
              | 'no-model'
              | 'no-text'
              | 'none-class'
              | 'low-score'
              | 'low-margin';
          workspace?: string;
          score?: number;
          margin?: number;
      };

/**
 * Decide, and say why. The gates are the same as `classifyWorkspace()`'s — this
 * is that function with the refusal kept.
 */
export function explainWorkspace(
    text: string,
    /** `null` forces "no model" (tests); omit to load the committed one. */
    model?: RouterModel | null
): RouterVerdict {
    const resolved = model === null ? undefined : (model ?? loadRouterModel());
    if (!resolved) return { accepted: false, reason: 'no-model' };

    const guess = classifyWithModel(resolved, text);
    if (!guess) return { accepted: false, reason: 'no-text' };

    const { workspace, score, margin } = guess;
    if (workspace === 'none') {
        return {
            accepted: false,
            reason: 'none-class',
            workspace,
            score,
            margin,
        };
    }
    if (score < ROUTER_MIN_SCORE) {
        return { accepted: false, reason: 'low-score', workspace, score, margin };
    }
    if (margin < ROUTER_MIN_MARGIN) {
        return { accepted: false, reason: 'low-margin', workspace, score, margin };
    }
    return { accepted: true, workspace, score, margin };
}

/**
 * The workspace an utterance is about, or undefined when it is unsure, when the
 * model is missing, or when the winner is the "no workspace" class.
 */
export function classifyWorkspace(
    text: string,
    model?: RouterModel | null
): WorkspaceGuess | undefined {
    const verdict = explainWorkspace(text, model);
    return verdict.accepted
        ? {
              workspace: verdict.workspace,
              score: verdict.score,
              margin: verdict.margin,
          }
        : undefined;
}
