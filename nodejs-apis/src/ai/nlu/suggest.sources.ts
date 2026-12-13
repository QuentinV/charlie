/**
 * Where the input completion gets its candidates: the shipped corpus, and the names
 * the house actually has.
 *
 * The corpus reader is deliberately **here and not shared with `train-router.ts`**:
 * that tool calls `main()` at import time (it retrains the router), so importing it
 * from the API would start a training job on a keystroke.
 *
 * Read once and cached: the corpus is a few thousand lines, and a completion runs on
 * every keystroke.
 */
import fs from 'fs';
import path from 'path';
import { cs } from '../../core/db';
import { SuggestSources } from './suggest.logic';

/** Same default and same relative path as the router trainer. */
const CORPUS = path.join('..', 'nlu-corpus-fr.md');

/** `- phrase → intent` → `phrase` (the shape `train-router.ts` parses). */
function parseLine(line: string): string | undefined {
    const match = line.match(/^-\s+(.+?)\s+→\s+(.*)$/);
    if (!match) return undefined;

    const text = match[1].replace(/[`*]/g, '').trim();
    const right = match[2].trim();
    // `⛔` is "do not do this": never suggest it.
    if (!text || right.startsWith('⛔')) return undefined;
    return text;
}

let cachedCorpus: string[] | undefined;

/**
 * The corpus sentences, read once (a missing file is not a failed completion).
 *
 * Split on `\r?\n`: the corpus is edited on Windows as often as on Linux, and a
 * trailing `\r` makes `(.+?)\s+→\s+(.*)$` match **nothing at all** — a silent empty
 * vocabulary, which is exactly how this reader first failed.
 */
export function corpusPhrases(file = CORPUS): string[] {
    if (cachedCorpus && file === CORPUS) return cachedCorpus;

    let phrases: string[] = [];
    try {
        for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
            const phrase = parseLine(line);
            if (phrase) phrases.push(phrase);
        }
    } catch {
        phrases = [];
    }
    if (file === CORPUS) cachedCorpus = phrases;
    return phrases;
}

/** The device and room names — the words this house actually has. */
export async function houseNames(): Promise<string[]> {
    const [devices, rooms] = await Promise.all([
        cs.devices.find({}).toArray(),
        cs.rooms.find({}).toArray(),
    ]);
    return [...devices.map((d) => d.name), ...rooms.map((r) => r.name)].filter(
        (name): name is string => !!name
    );
}

/**
 * Everything a completion can draw from. The **history** — what this person already
 * said — is not read here yet: it needs the activity log grouped per voice profile,
 * and the corpus already carries the cold house (a new household has no history at
 * all, which is exactly when the vocabulary matters most).
 */
export async function completionSources(): Promise<SuggestSources> {
    return {
        vocabulary: corpusPhrases(),
        names: await houseNames().catch(() => []),
    };
}
