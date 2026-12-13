/**
 * Offline miner for the NLU (a tool, not a test).
 *
 * Two reports, both about growing the vocabulary from real usage instead of
 * guesswork:
 *
 *   * **fuzzy wins on a `text` slot** — the utterance *did* classify, but only
 *     because the trigger was forgiving (score < 1). That is the signature of a
 *     phrasing nobody declared, and the leftover became data (an item, a query, a
 *     label). A declaration fixes it; it is the actionable half.
 *   * the utterances the router could NOT classify (`[nlu] Cannot find intent for
 *     …`), grouped by folded form, with the closest existing trigger — a miss
 *     needs a new intent or trigger.
 *
 *   npx tsx src/ai/nlu/mine.ts [limit]
 *
 * Needs the `activities` collection (DB_HOST), so run it where the brain runs.
 */
import 'dotenv/config';
import { fuzzyWins, rankFuzzyWins } from './mine.logic';
import { cs, init } from '../../core/db';
import { allTriggers } from './nlu';
import { compareTwoStrings, normalize } from './utils';

const MISS_PREFIX = 'Cannot find intent for ';
const DEFAULT_LIMIT = 40;

/** The router's own comparison: the first words of the text vs a trigger. */
function prefixScore(text: string, trigger: string): number {
    const textWords = text.trim().split(/\s+/);
    const triggerWords = trigger.trim().split(/\s+/);
    if (textWords.length < triggerWords.length) return 0;
    return compareTwoStrings(
        textWords.slice(0, triggerWords.length).join(' '),
        trigger
    );
}

async function main() {
    const limit = Number(process.argv[2]) || DEFAULT_LIMIT;

    await init();

    // 1. Fuzzy wins on a text slot: matched, but only by being forgiven.
    const turns = await cs.activities
        .find({ from: 'nlu-context', message: { $regex: '^"' } })
        .sort({ modified: -1 })
        .limit(5000)
        .toArray();
    const wins = rankFuzzyWins(
        fuzzyWins(turns.map((doc) => String(doc.message ?? ''))),
        limit
    );
    if (!wins.length) {
        console.log('No fuzzy win on a text slot.');
    } else {
        console.log(
            `\n${wins.length} fuzzy win(s) on a text slot — phrasing not declared:\n`
        );
        for (const { win, count } of wins) {
            console.log(
                `  ${String(count).padStart(4)}×  ${win.text}\n        ${win.intent} via <${win.trigger}> (${win.score.toFixed(2)})`
            );
        }
    }

    // 2. The utterances nothing matched at all.
    const docs = await cs.activities
        .find({ from: 'nlu', message: { $regex: `^${MISS_PREFIX}` } })
        .sort({ modified: -1 })
        .limit(5000)
        .toArray();

    const counts = new Map<string, { text: string; count: number }>();
    for (const doc of docs) {
        const text = String(doc.message ?? '')
            .slice(MISS_PREFIX.length)
            .trim();
        if (!text) continue;
        const key = normalize(text);
        const entry = counts.get(key);
        if (entry) entry.count += 1;
        else counts.set(key, { text, count: 1 });
    }

    const triggers = allTriggers().map((t) => ({
        ...t,
        trigger: normalize(t.trigger),
    }));

    const ranked = [...counts.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, limit);

    if (!ranked.length) {
        console.log('No unmatched utterance in the activity log.');
        return;
    }

    console.log(
        `\n${ranked.length} unmatched utterance(s), most frequent first:\n`
    );
    for (const { text, count } of ranked) {
        const needle = normalize(text);
        let best: (typeof triggers)[number] | undefined;
        let bestScore = 0;
        for (const trigger of triggers) {
            const score = prefixScore(needle, trigger.trigger);
            if (score > bestScore) {
                bestScore = score;
                best = trigger;
            }
        }
        const hint =
            best && bestScore >= 0.6
                ? `→ proche de « ${best.trigger} » (${best.intent}${
                      best.scoped ? ', contexte' : ''
                  }, ${bestScore.toFixed(2)})`
                : '→ aucun déclencheur proche : intent/verbe à créer';
        console.log(`  ${String(count).padStart(4)}×  ${text}\n        ${hint}`);
    }
    console.log('');
}

main()
    .then(() => process.exit(0))
    .catch((e) => {
        console.error(e);
        process.exit(1);
    });