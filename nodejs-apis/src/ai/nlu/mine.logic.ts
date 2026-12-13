/**
 * The pure half of the NLU miner (`mine.ts`): what a turn line says, and which
 * wins are worth a report.
 *
 * A **fuzzy win on a `text` slot** is how a phrasing nobody declared silently
 * becomes data — an item, a query, a timer label. The trigger matched at less
 * than 1, so the classifier had to be *forgiving*, which means the phrase is not
 * written down anywhere. Those are the ones to declare. A fuzzy win on a `room`
 * is left out on purpose: the house is asked and fails *loudly* ("précise la
 * pièce"), so it never becomes data.
 */
import { allTriggers, intentConfigByName } from './nlu';
import { normalize } from './utils';

/** One fuzzy win, read back from a turn line. */
export interface FuzzyWin {
    /** The utterance as it was said. */
    text: string;
    intent: string;
    /** The `starts` entry that won — the one that was forgiving. */
    trigger: string;
    score: number;
}

const TEXT_RE = /^"([^"]*)"/;
const INTENT_RE = /intent=([^ |]+)/;
const MATCH_RE = /match=<([^>]*)>\s*([\d.]+)/;

/** Intents whose leftover becomes silent data (they declare a `text` slot). */
export function textSlotIntents(): Set<string> {
    const out = new Set<string>();
    for (const { intent } of allTriggers()) {
        const config = intentConfigByName(intent);
        const declares = (config?.slots ?? []).some(
            (slot) => (typeof slot === 'string' ? slot : slot.key) === 'text'
        );
        if (declares) out.add(intent);
    }
    return out;
}

/** Read one turn line as a fuzzy win, or nothing when it is not one. */
export function parseTraceLine(line: string): FuzzyWin | undefined {
    const text = TEXT_RE.exec(line)?.[1];
    const intent = INTENT_RE.exec(line)?.[1];
    const match = MATCH_RE.exec(line);
    if (!text || !intent || intent === '-' || !match) return undefined;

    const score = Number(match[2]);
    // An exact win needed no forgiveness: the phrase is declared.
    if (!Number.isFinite(score) || score >= 1) return undefined;
    return { text, intent, trigger: match[1], score };
}

/** The turn lines that are worth a report, in the order they were read. */
export function fuzzyWins(lines: string[]): FuzzyWin[] {
    const watchers = textSlotIntents();
    const out: FuzzyWin[] = [];
    for (const line of lines) {
        const win = parseTraceLine(line);
        if (win && watchers.has(win.intent)) out.push(win);
    }
    return out;
}

/** Group the wins by (folded text, intent), most frequent first. */
export function rankFuzzyWins(
    wins: FuzzyWin[],
    limit = 40
): { win: FuzzyWin; count: number }[] {
    const counts = new Map<string, { win: FuzzyWin; count: number }>();
    for (const win of wins) {
        const key = `${normalize(win.text)}|${win.intent}`;
        const found = counts.get(key);
        if (found) found.count += 1;
        else counts.set(key, { win, count: 1 });
    }
    return [...counts.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, limit);
}