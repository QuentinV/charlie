/**
 * The French data of the NLU, in one folder:
 *
 *   * `config.yml`  — **how the language looks**: filling words, number words,
 *                     pronouns, politeness, discourse markers, clause openers;
 *   * `intents.yml` — **what this house's phrases mean**: intents, contexts,
 *                     slots, synonyms.
 *
 * Two files because they have two reasons to change (French gained a pronoun /
 * the house bought a lamp), and because reading the language assumptions of the
 * engine should be one file, not a grep through the matcher.
 *
 * Loaded **once** at import, exactly like `intents.yml` — same yaml, same
 * cwd-relative path — and normalized at load: every comparison in the engine
 * happens on `normalize()`d text, so an accented entry in the data file would be
 * silently unreachable (an `'à'` used to sit in the filling words, and the slot
 * value came out "lait a liste").
 */
import fs from 'fs';
import yaml from 'js-yaml';
import { normalize } from '../normalize';

interface FrenchConfig {
    leadIns?: string[];
    trailingPoliteness?: string[];
    continuationParticles?: string[];
    continuationOpeners?: string[];
    discourseOnly?: string[];
    clauseOpeners?: string[];
    leadingArticle?: string;
    numberWords?: Record<string, string>;
    fillingWords?: string[];
    pronouns?: string[];
}

const file = fs.readFileSync('./src/ai/nlu/french/config.yml', 'utf8');
const config = yaml.load(file) as FrenchConfig;

/** Every list is compared against folded text, so they are folded once, here. */
const folded = (words?: string[]): string[] => (words ?? []).map(normalize);

export const LEAD_INS = folded(config.leadIns);
export const TRAILING_POLITENESS = folded(config.trailingPoliteness);
export const CONTINUATION_PARTICLES = folded(config.continuationParticles);
export const CONTINUATION_OPENERS = folded(config.continuationOpeners);
export const DISCOURSE_ONLY = folded(config.discourseOnly);
export const CLAUSE_OPENERS = folded(config.clauseOpeners);
export const LEADING_ARTICLE = new RegExp(config.leadingArticle ?? '');
export const NUMBER_WORDS: Record<string, string> = config.numberWords ?? {};

/** `Set`s because both are consulted **per word**, on every comparison. */
export const FILLING_WORDS = new Set(folded(config.fillingWords));
export const PRONOUNS = new Set(folded(config.pronouns));

// ---------------------------------------------------------------------------
// `intents.yml` — the house's vocabulary, loaded here too so the folder is the
// only place that reads French data (and the matcher does no file IO at all).
// ---------------------------------------------------------------------------

/** One slot of an intent: a slot key, optionally filled from the turn's focus. */
export type IntentSlot = string | { key: string; fromFocus?: string };

/** One intent, either global or scoped to a skill context. */
export interface IntentConfig {
    starts: string[];
    /**
     * Phrases that close the utterance **after** the object ("ajoute du lait **à la
     * liste de courses**"): stripped from the end of a free-text slot, so the
     * destination belongs to the command, not to the item. Declared per intent —
     * only the intents that own a destination strip one.
     */
    ends?: string[];
    slots?: IntentSlot[];
}

export interface SlotConfig {
    type: string;
    keys: string[];
    filterFillingsWords?: boolean;
}

export type Synonyms = { [name: string]: string[] };

export interface IntentsConfig {
    intents: { [name: string]: IntentConfig };
    /** Context-scoped intents, only matchable while the context is active. */
    contexts?: { [name: string]: { intents: { [name: string]: IntentConfig } } };
    slots?: { [name: string]: SlotConfig };
    synonyms?: Synonyms;
}

const intentsFile = fs.readFileSync('./src/ai/nlu/french/intents.yml', 'utf8');

/** The loaded `intents.yml` (`ends:` anchored lists are resolved by the loader). */
export const INTENTS_CONFIG = yaml.load(intentsFile) as IntentsConfig;
