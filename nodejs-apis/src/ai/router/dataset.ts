/**
 * The training corpus for the router — generated, not harvested.
 *
 * There is no production log to mine (the deployment is local), so the corpus is
 * built from the three things the house already knows:
 *
 *   * `ai/nlu/intents.yml` — the utterance vocabulary the rule NLU accumulated
 *     (triggers, device synonyms, nuance words, plurals, time units);
 *   * `schema.ts` — the action table, which is also the target dialect's grammar;
 *   * `matrix.ts` — the held-out evaluation set (`export.ts` writes it as
 *     `eval.jsonl`), deliberately **not** used for training.
 *
 * Two properties make this trustworthy:
 *
 *   1. **The targets are written by `renderTarget()`, the mirror of `parse.ts`,
 *      and a test round-trips every one of them** — so the dataset can never
 *      contain a call the parser cannot read.
 *   2. **Every row is replayed through `guards.ts`** (`dataset.test.ts`): if the
 *      model learned to emit it, the guard must accept it and the action must be
 *      the expected one. A dataset row the guards refuse is a contradiction that
 *      would teach the model to answer nothing.
 *
 * Everything is deterministic (seeded PRNG, no `Math.random`), so regenerating
 * the corpus produces the same bytes and a diff means a real change.
 */
import fs from 'fs';
import yaml from 'js-yaml';
import { ParsedCall } from './parse';
import { RouterWindowInput, renderUserTurn } from './window';
import { findAction } from './schema';

/** One training example: the prompt the router sends, the answer it must give. */
export interface DatasetRow {
    /** Window + utterance, rendered exactly as `renderUserTurn()` does. */
    prompt: string;
    /** The expected answer, in the FunctionGemma dialect, closed by `<end_of_turn>`. */
    target: string;
    /** Action of the first (here: only) call, for validation and stats. */
    action: string;
    /** `nlu:<intent>` — where the utterance came from. */
    origin: string;
}

/** The end of a model turn: what the stock model never emits (see `router.ts`). */
export const TARGET_END = '<end_of_turn>';
const CALL_OPEN = '<start_function_call>';
const CALL_CLOSE = '<end_function_call>';

/**
 * Write one call in the dialect the model must learn.
 *
 * The mirror of `parse.ts#parseFunctionCalls`: strings are `<escape>`-wrapped
 * (and so may contain commas, braces and colons), numbers and booleans are bare,
 * and parameters come out in **table order** so the same call always renders to
 * the same bytes.
 */
export function renderTarget(call: ParsedCall): string {
    const params = Object.entries(call.args ?? {})
        .map(([key, value]) => `${key}:${renderValue(value)}`)
        .join(',');

    return `${CALL_OPEN}call:${call.name}{${params}}${CALL_CLOSE}${TARGET_END}`;
}

function renderValue(value: unknown): string {
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'number') return String(value);
    if (Array.isArray(value)) return `[${value.map(renderValue).join(',')}]`;
    if (value && typeof value === 'object') {
        const inner = Object.entries(value as { [key: string]: unknown })
            .map(([key, item]) => `${key}:${renderValue(item)}`)
            .join(',');
        return `{${inner}}`;
    }
    return `<escape>${String(value ?? '')}<escape>`;
}

/* ------------------------------------------------------------ vocabulary */

interface IntentConfig {
    starts: string[];
    slots?: string[];
}

interface NluConfig {
    intents: { [name: string]: IntentConfig };
    contexts?: { [name: string]: { intents: { [name: string]: IntentConfig } } };
    synonyms?: { [name: string]: string[] };
}

/** The `intents.yml` vocabulary the generator composes from. */
export interface Vocabulary {
    deviceTypes: string[];
    rooms: string[];
    nuance: { slightly: string[]; strongly: string[] };
    plural: string[];
    house: string[];
}

let CACHE: { config: NluConfig; vocabulary: Vocabulary } | null = null;

/** Read `intents.yml` once (it is the rule NLU's own vocabulary file). */
export function loadVocabulary(): { config: NluConfig; vocabulary: Vocabulary } {
    if (CACHE) return CACHE;

    const file = './src/ai/nlu/intents.yml';
    if (!fs.existsSync(file)) {
        throw new Error(
            `dataset: ${file} not found — run from nodejs-apis (the cwd ai/nlu/nlu.ts requires)`
        );
    }

    const config = yaml.load(fs.readFileSync(file, 'utf8')) as NluConfig;
    const groups = config.synonyms ?? {};

    CACHE = {
        config,
        vocabulary: {
            // Device words come from the `light` / `shutter` / … synonym groups:
            // the vocabulary the house actually speaks.
            deviceTypes: ['light', 'shutter', 'thermostat', 'tv', 'switch'].filter(
                (key) => (groups[key] ?? []).length > 0
            ),
            // `room` is a free string in the NLU, so the rooms are the ones a
            // French house has; the model learns to pass them through verbatim.
            rooms: [
                'salon',
                'cuisine',
                'chambre',
                'bureau',
                'salle de bain',
                'entrée',
                'garage',
                'chambre des parents',
                'salle à manger',
            ],
            nuance: {
                slightly: groups.slightly ?? ['un peu'],
                strongly: groups.strongly ?? ['beaucoup'],
            },
            plural: groups.plurial ?? ['tous'],
            house: groups.house ?? ['maison'],
        },
    };
    return CACHE;
}

/** The `starts` of an intent (global or context-scoped), or `[]`. */
export function startsOf(intent: string): string[] {
    const { config } = loadVocabulary();
    const direct = config.intents?.[intent]?.starts;
    if (direct) return direct;
    for (const context of Object.values(config.contexts ?? {})) {
        const scoped = context.intents?.[intent]?.starts;
        if (scoped) return scoped;
    }
    return [];
}

/** Words of a synonym group (`light` → lumière, lampe, ampoule…). */
export function synonymsOf(key: string): string[] {
    const { config } = loadVocabulary();
    return config.synonyms?.[key] ?? [];
}

/* ---------------------------------------------------------- determinism */

/** Seeded PRNG (xorshift32): the corpus must be reproducible byte for byte. */
export interface Random {
    pick<T>(items: T[]): T;
    int(maxExclusive: number): number;
    chance(probability: number): boolean;
}

export function makeRandom(seed = 20260401): Random {
    let state = seed >>> 0 || 1;
    const next = () => {
        state ^= state << 13;
        state >>>= 0;
        state ^= state >>> 17;
        state ^= state << 5;
        state >>>= 0;
        return state / 0x100000000;
    };

    return {
        pick<T>(items: T[]): T {
            return items[Math.floor(next() * items.length) % items.length];
        },
        int(maxExclusive: number): number {
            return Math.floor(next() * maxExclusive);
        },
        chance(probability: number): boolean {
            return next() < probability;
        },
    };
}

/* --------------------------------------------------------------- windows */

/** The recipe the cooking windows are about (same one as `matrix.ts`). */
export const RECIPE_STEPS = [
    'Éplucher et émincer les oignons.',
    'Faire revenir les oignons et l ail 3 minutes.',
    'Ajouter le riz arborio et nacrer 2 minutes.',
    'Mouiller avec le bouillon et laisser mijoter 18 minutes.',
    'Ajouter la crème fraîche et servir.',
];

export const RECIPE_INGREDIENTS = [
    'oignons',
    'ail',
    'riz arborio',
    'bouillon',
    'crème fraîche',
];

/** A voice-only endpoint, browsing. */
export function speakerWindow(random: Random): RouterWindowInput {
    return {
        device: 'speaker',
        mode: 'browsing',
        ...(random.chance(0.5)
            ? { memoryHint: `dernier=${random.pick(['lampe du salon', 'volet de la chambre', 'télé'])}` }
            : {}),
    };
}

/** The screen device, browsing (no dish started). */
export function browseWindow(random: Random): RouterWindowInput {
    return { device: 'echo-cook', mode: 'browsing' };
}

/** A cooking turn on step `index` (0-based), with or without a timer. */
export function cookingWindowAt(
    index: number,
    random: Random
): RouterWindowInput {
    return {
        device: 'echo-cook',
        mode: 'cooking',
        step: {
            index,
            total: RECIPE_STEPS.length,
            current: RECIPE_STEPS[index],
            next: RECIPE_STEPS[index + 1],
        },
        ...(random.chance(0.6)
            ? { timers: [{ label: random.pick(['pâtes', 'riz', 'four']), ms: 6 * 60 * 1000 }] }
            : {}),
        ...(random.chance(0.4) ? { memoryHint: 'dernier=lampe du salon' } : {}),
    };
}

/* ----------------------------------------------------------------- noise */

/** Fold accents the way speech-to-text sometimes does. */
export function stripAccents(text: string): string {
    return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Apply at most one realistic ASR defect.
 *
 * Deliberately gentle, and it **never touches a digit**: the guards require the
 * number of a timer to be found in the utterance, so a corpus that mangled `10`
 * into `lo` would teach the model to answer something we then refuse.
 */
export function noisify(text: string, random: Random): string {
    if (!random.chance(0.25)) return text;

    const defect = random.int(3);
    if (defect === 0) return stripAccents(text);
    if (defect === 1) return text.replace(/'/g, ' ');
    // A dropped plural or a duplicated letter, on one word only.
    const words = text.split(' ');
    const index = random.int(words.length);
    words[index] = random.chance(0.5)
        ? words[index].replace(/s\b/, '')
        : words[index].replace(/([a-z])\1?$/i, '$1$1');
    return words.join(' ');
}

/* ------------------------------------------------------------------ rows */

/**
 * Arguments in **action-table order**.
 *
 * The target must render the same bytes for the same call, and the order the
 * model sees is the order of the declarations — so a builder's own key order
 * must never leak into the answer.
 */
export function orderedArgs(
    action: string,
    args: { [key: string]: unknown }
): { [key: string]: unknown } {
    const declared = findAction(action)?.params ?? {};
    const out: { [key: string]: unknown } = {};
    for (const key of Object.keys(declared)) {
        if (args?.[key] !== undefined) out[key] = args[key];
    }
    return out;
}

/** Build one row, rendering the prompt the same way `router.ts` does. */
export function makeRow(
    utterance: string,
    call: ParsedCall,
    window: RouterWindowInput,
    origin: string
): DatasetRow {
    const ordered: ParsedCall = {
        name: call.name,
        args: orderedArgs(call.name, call.args ?? {}),
    };
    return {
        prompt: renderUserTurn(window, utterance),
        target: renderTarget(ordered),
        action: call.name,
        origin,
    };
}

/* ------------------------------------------------------- device builders */

/** The article of a room, so "dans le salon" / "dans l entrée" read right. */
const ROOM_ARTICLES: { [room: string]: string } = {
    salon: 'le',
    cuisine: 'la',
    chambre: 'la',
    bureau: 'le',
    'salle de bain': 'la',
    entrée: "l'",
    garage: 'le',
    'chambre des parents': 'la',
    'salle à manger': 'la',
};

/** The article a device word takes, per type. */
const DEVICE_ARTICLES: { [type: string]: string } = {
    light: 'la',
    shutter: 'le',
    thermostat: 'le',
    tv: 'la',
    switch: 'le',
};

/** "dans le salon" / "dans la cuisine" / "dans l entrée". */
function inRoom(room: string): string {
    const article = ROOM_ARTICLES[room] ?? 'la';
    return article === "l'" ? `dans l ${room}` : `dans ${article} ${room}`;
}

/** Naive French plural — the words used here all take an `s`. */
function pluralOf(word: string): string {
    return /[sxz]$/.test(word) ? word : `${word}s`;
}

/** `turnOnDevice` … → the `device_command` action they collapse into. */
const DEVICE_VERBS: [string, string][] = [
    ['turnOnDevice', 'on'],
    ['turnOffDevice', 'off'],
    ['openDevice', 'open'],
    ['closeDevice', 'close'],
    ['pauseDevice', 'pause'],
];

/**
 * `device_command`: the 15 device intents of the NLU, composed from the same
 * vocabulary (verbs × device words × rooms) plus the variants the guards know
 * about — plural, whole house, nuance, level.
 */
function deviceCommandRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const { vocabulary } = loadVocabulary();
    const push = (utterance: string, args: { [key: string]: unknown }) =>
        rows.push(
            makeRow(
                noisify(utterance, random),
                { name: 'device_command', args },
                speakerWindow(random),
                'nlu:device'
            )
        );

    for (const [intent, action] of DEVICE_VERBS) {
        for (const start of startsOf(intent)) {
            for (const type of vocabulary.deviceTypes) {
                const words = synonymsOf(type);
                const article = DEVICE_ARTICLES[type] ?? 'la';
                if (!words.length) continue;

                const room = random.pick(vocabulary.rooms);
                push(`${start} ${article} ${words[0]} ${inRoom(room)}`, {
                    room,
                    type,
                    action,
                });

                if (words[1]) {
                    push(`${start} ${article} ${words[1]} ${inRoom(room)}`, {
                        room,
                        type,
                        action,
                    });
                }

                // "allume toutes les lumières du salon" / "… de la maison"
                if (action === 'on' || action === 'off') {
                    const plural = random.pick(vocabulary.plural);
                    push(
                        `${start} ${plural} les ${pluralOf(words[0])} ${inRoom(room)}`,
                        { room, type, plural: true, action }
                    );
                    push(
                        `${start} ${plural} les ${pluralOf(words[0])} de la ${vocabulary.house[0]}`,
                        { room: 'maison', type, plural: true, action }
                    );

                    // nuance: "monte un peu la lumière"
                    const delta = random.chance(0.5) ? 'slightly' : 'strongly';
                    push(
                        `${start} ${vocabulary.nuance[delta][0]} ${article} ${words[0]}`,
                        { type, action, delta }
                    );
                }
            }
        }
    }

    // Level requests: the number must be in the sentence (the guard checks it).
    for (const level of [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
        const room = random.pick(vocabulary.rooms);
        push(`mets la lumière ${inRoom(room)} à ${level}`, {
            room,
            type: 'light',
            action: 'on',
            level,
        });
        push(`règle la luminosité ${inRoom(room)} sur ${level}`, {
            room,
            type: 'light',
            action: 'on',
            level,
        });
    }
    for (const level of [10, 20, 30, 40, 50]) {
        push(`mets le son de la télé à ${level}`, { type: 'tv', action: 'on', level });
    }

    return rows;
}

/** `device_query`: "est-ce que la lumière du salon est allumée ?" */
function deviceQueryRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const { vocabulary } = loadVocabulary();
    const push = (utterance: string, args: { [key: string]: unknown }) =>
        rows.push(
            makeRow(
                noisify(utterance, random),
                { name: 'device_query', args },
                speakerWindow(random),
                'nlu:deviceStateQuery'
            )
        );

    // The NLU trigger is "est ce que": it only becomes a question once a verb is
    // appended, so the composed form states what the query asks.
    for (const start of startsOf('deviceStateQuery')) {
        for (const type of vocabulary.deviceTypes) {
            const words = synonymsOf(type);
            const article = DEVICE_ARTICLES[type] ?? 'la';
            if (!words.length) continue;
            const room = random.pick(vocabulary.rooms);
            push(`${start} ${article} ${words[0]} ${inRoom(room)} fonctionne`, {
                room,
                type,
            });
        }
    }

    // One question per device word, in the forms a person actually asks.
    for (const type of vocabulary.deviceTypes) {
        for (const word of synonymsOf(type).slice(0, 4)) {
            const room = random.pick(vocabulary.rooms);
            for (const template of [
                (w: string) => `est-ce que la ${w} ${inRoom(room)} est allumée`,
                (w: string) => `la ${w} ${inRoom(room)} est allumée ?`,
                (w: string) => `tu peux me dire si la ${w} ${inRoom(room)} est allumée ?`,
            ]) {
                push(template(word), { room, type });
            }
        }
    }

    // The question forms a person actually says.
    const forms: [string, { [key: string]: unknown }][] = [
        ['est-ce que la lumière du salon est allumée ?', { room: 'salon', type: 'light' }],
        ['est-ce que le volet de la chambre est fermé ?', { room: 'chambre', type: 'shutter' }],
        ['les volets sont ouverts ?', { type: 'shutter' }],
        ['la télé est allumée ?', { type: 'tv' }],
        ['le chauffage est en marche ?', { type: 'thermostat' }],
        ['quelle est la température de la chambre ?', { room: 'chambre', type: 'thermostat' }],
    ];
    for (const [form, args] of forms) push(form, args);

    return rows;
}

/** `set_thermostat`: the one action that always carries a number. */
function thermostatRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const { vocabulary } = loadVocabulary();
    const push = (utterance: string, args: { [key: string]: unknown }) =>
        rows.push(
            makeRow(
                noisify(utterance, random),
                { name: 'set_thermostat', args },
                speakerWindow(random),
                'nlu:setTemperature'
            )
        );

    const words = synonymsOf('thermostat');
    // A handful of triggers is enough: seven temperatures × fourteen triggers
    // made this action the second biggest class, and a balanced corpus matters
    // more for a 270M than raw volume.
    for (const start of startsOf('setTemperature').slice(0, 6)) {
        // The triggers already name the device ("mets la clim", "chauffe à"): a
        // device word is only appended when the trigger does not.
        const namesDevice = /(clim|thermostat|temperature|temp)$/.test(start);
        const endsWithPreposition = /( a| à)$/.test(start);

        for (const temperature of [17, 18, 19, 20, 21, 22, 23]) {
            const room = random.pick(vocabulary.rooms);
            const word = random.pick(words.slice(0, 3));
            const sentence = endsWithPreposition
                ? `${start} ${temperature}`
                : `${start} ${namesDevice ? 'à' : `${word ? `le ${word}` : 'à'}`} ${temperature}`;

            push(
                sentence,
                namesDevice || !word
                    ? { temperature }
                    : { device: word, temperature }
            );

            if (namesDevice) {
                push(`${start} ${inRoom(room)} à ${temperature}`, { room, temperature });
            } else {
                push(`chauffe ${inRoom(room)} à ${temperature}`, { room, temperature });
            }
        }
    }
    return rows;
}

/** `device_function`: the dynamic surface — a key of the TV remote. */
function deviceFunctionRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const push = (utterance: string, args: { [key: string]: unknown }) =>
        rows.push(
            makeRow(
                noisify(utterance, random),
                { name: 'device_function', args },
                speakerWindow(random),
                'nlu:deviceFunction'
            )
        );

    for (const key of ['menu', 'accueil', 'retour', 'ok', 'info', 'guide']) {
        push(`appuie sur la touche ${key} de la télé`, { device: 'télé', function: key });
        push(`la touche ${key} du salon`, { device: 'télé du salon', function: key });
    }
    for (const source of ['HDMI 1', 'HDMI 2', 'la source 3']) {
        push(`change la source de la télé sur ${source}`, {
            device: 'télé',
            function: 'source',
            value: source,
        });
        push(`mets la télé sur ${source}`, {
            device: 'télé',
            function: 'source',
            value: source,
        });
    }
    return rows;
}

/* ---------------------------------------------------------- timer builders */

/** Durations in the forms a person says them (each backed by its sentence). */
const DURATIONS: [string, number][] = [
    ['2 minutes', 2],
    ['3 minutes', 3],
    ['5 minutes', 5],
    ['8 minutes', 8],
    ['10 minutes', 10],
    ['15 minutes', 15],
    ['20 minutes', 20],
    ['30 minutes', 30],
    ['45 minutes', 45],
    ['une heure', 60],
    ['1 h 30', 90],
    ['dix minutes', 10],
    ['douze minutes', 12],
    ['vingt minutes', 20],
];

/** Labels a household gives its timers, as bare nouns. */
const TIMER_LABELS = ['pâtes', 'riz', 'four', 'sauce', 'thé', 'viande'];

function timerRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const push = (
        utterance: string,
        args: { [key: string]: unknown },
        window?: RouterWindowInput
    ) =>
        rows.push(
            makeRow(
                noisify(utterance, random),
                { name: 'timer', args },
                window ?? speakerWindow(random),
                'nlu:setTimer'
            )
        );

    for (const start of startsOf('setTimer').slice(0, 6)) {
        for (const [spoken, minutes] of DURATIONS) {
            const label = random.chance(0.6) ? random.pick(TIMER_LABELS) : '';
            push(`${start} ${spoken}${label ? ` pour les ${label}` : ''}`, {
                action: 'start',
                minutes,
                // The stored label is what the cook hears back ("les pâtes").
                ...(label ? { label: `les ${label}` } : {}),
            });
        }
    }

    // The same request inside a dish: the step is on screen, the timer is short.
    for (const index of [1, 3]) {
        push(
            'mets un minuteur de 18 minutes',
            { action: 'start', minutes: 18, label: 'la cuisson' },
            cookingWindowAt(index, random)
        );
        push(
            'mets un minuteur de 3 minutes pour les oignons',
            { action: 'start', minutes: 3, label: 'les oignons' },
            cookingWindowAt(index, random)
        );
    }

    for (const start of startsOf('cancelTimer')) {
        for (const label of TIMER_LABELS) {
            push(`${start} des ${label}`, { action: 'cancel', label: `les ${label}` });
            push(`${start} de la ${label}`, { action: 'cancel', label: `la ${label}` });
        }
        push(`${start}`, { action: 'cancel' });
    }

    for (const start of startsOf('askTimers')) {
        push(start, { action: 'list' });
        push(`${start} des minuteurs`, { action: 'list' });
    }

    return rows;
}

/* ---------------------------------------------------------- music builders */

function musicRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const push = (utterance: string, args: { [key: string]: unknown }, origin: string) =>
        rows.push(
            makeRow(
                noisify(utterance, random),
                { name: 'play_music', args },
                speakerWindow(random),
                origin
            )
        );

    for (const start of startsOf('playMusic')) push(start, { action: 'play' }, 'nlu:playMusic');

    for (const term of [
        'du jazz',
        'du classique',
        'les Beatles',
        'une playlist relaxante',
        'du piano',
        'de la variété française',
    ]) {
        push(`joue ${term}`, { action: 'play', query: term }, 'nlu:playMusic');
        push(`mets ${term}`, { action: 'play', query: term }, 'nlu:playMusic');
        push(`je veux écouter ${term}`, { action: 'play', query: term }, 'nlu:playMusic');
    }

    const controls: [string, string][] = [
        ['coupe la musique', 'pause'],
        ['mets la musique en pause', 'pause'],
        ['remets la musique', 'resume'],
        ['chanson suivante', 'skip'],
        ['passe à la chanson suivante', 'skip'],
        ['arrête la musique', 'stop'],
    ];
    for (const [text, action] of controls) push(text, { action }, 'nlu:playMusic');

    return rows;
}

/* ------------------------------------------- shopping, recipes, cooking */

function shoppingRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    // The NLU triggers end with an article ("ajoute du"), so the item is
    // composed here instead of concatenated: "ajoute du du lait" is not French.
    const items = [
        'du lait',
        'du pain',
        'des oeufs et une baguette',
        'des tomates et de la mozzarella',
        'du café',
        'des pommes de terre',
        'du papier toilette',
        'de la crème fraîche',
    ];
    const templates = [
        (item: string) => `ajoute ${item}`,
        (item: string) => `rajoute ${item}`,
        (item: string) => `ajoute ${item} à la liste de courses`,
        (item: string) => `mets ${item} sur la liste`,
    ];

    for (const item of items) {
        for (const template of templates) {
            rows.push(
                makeRow(
                    noisify(template(item), random),
                    { name: 'shopping', args: { action: 'add', items: item } },
                    speakerWindow(random),
                    'nlu:addShoppingItem'
                )
            );
        }
    }

    for (const start of startsOf('askShoppingList')) {
        rows.push(
            makeRow(
                start,
                { name: 'shopping', args: { action: 'read' } },
                speakerWindow(random),
                'nlu:askShoppingList'
            )
        );
    }

    return rows;
}

function recipeRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const queries = [
        'poulet basquaise',
        'crêpes',
        'gratin dauphinois',
        'tarte aux pommes',
        'soupe de légumes',
        'saumon au four',
        'ratatouille',
    ];

    for (const start of startsOf('searchRecipe')) {
        for (const query of queries) {
            rows.push(
                makeRow(
                    noisify(`${start} ${query}`, random),
                    { name: 'recipes', args: { action: 'search', query } },
                    browseWindow(random),
                    'nlu:searchRecipe'
                )
            );
        }
    }

    for (const start of startsOf('addRecipeIngredients')) {
        for (const query of queries.slice(0, 4)) {
            rows.push(
                makeRow(
                    noisify(`${start} ${query}`, random),
                    { name: 'recipes', args: { action: 'add_to_shopping', query } },
                    speakerWindow(random),
                    'nlu:addRecipeIngredients'
                )
            );
        }
    }

    return rows;
}

/** An ingredient with the words a cook uses for it. */
const SPOKEN_INGREDIENTS: { name: string; spoken: string; step: number }[] = [
    { name: 'oignons', spoken: 'les oignons', step: 1 },
    { name: 'ail', spoken: "l'ail", step: 1 },
    { name: 'riz arborio', spoken: 'le riz arborio', step: 2 },
    { name: 'bouillon', spoken: 'le bouillon', step: 3 },
    { name: 'crème fraîche', spoken: 'la crème fraîche', step: 4 },
];

/** The progress verbs a cook uses, with and without accents. */
const PROGRESS_VERBS = [
    "j'ai ajouté",
    "j'ai mis",
    "j'ai versé",
    "j'ai coupé",
    "j'ai mélangé",
    'j ai ajoute',
    "j'ai fini de mettre",
];

function cookRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];

    // Starting a recipe: the screen device, browsing.
    for (const start of startsOf('startCooking')) {
        for (const query of ['gratin dauphinois', 'poulet basquiaise', 'crêpes', 'ratatouille']) {
            rows.push(
                makeRow(
                    noisify(`${start} ${query}`, random),
                    { name: 'cook', args: { action: 'start', query } },
                    browseWindow(random),
                    'nlu:startCooking'
                )
            );
        }
    }

    // Progress: the ingredient must exist in the recipe (the guard checks it).
    for (const ingredient of SPOKEN_INGREDIENTS) {
        for (const verb of PROGRESS_VERBS) {
            const index = Math.max(0, ingredient.step - 1);
            rows.push(
                makeRow(
                    noisify(`${verb} ${ingredient.spoken}`, random),
                    {
                        name: 'cook',
                        args: {
                            action: 'progress',
                            ingredient: ingredient.name,
                            ...(random.chance(0.5) ? { step: index + 1 } : {}),
                        },
                    },
                    cookingWindowAt(index, random),
                    'nlu:cookProgress'
                )
            );
        }
    }

    // Passive narration and the "done" forms, which mean the same thing.
    const narration = [
        'les oignons sont dans la poêle',
        "l'ail est haché",
        'le riz est nacré',
        'c est fait',
        'etape suivante',
        "j'ai terminé cette étape",
    ];
    for (const text of narration) {
        rows.push(
            makeRow(
                noisify(text, random),
                { name: 'cook', args: { action: 'progress', ingredient: 'oignons' } },
                cookingWindowAt(1, random),
                'nlu:cookProgress'
            )
        );
    }

    for (const start of startsOf('cookNext')) {
        rows.push(
            makeRow(
                noisify(start, random),
                { name: 'cook', args: { action: 'next' } },
                cookingWindowAt(random.int(3), random),
                'nlu:cookNext'
            )
        );
    }

    for (const start of startsOf('cookFinish')) {
        rows.push(
            makeRow(
                noisify(start, random),
                { name: 'cook', args: { action: 'finish' } },
                cookingWindowAt(4, random),
                'nlu:cookFinish'
            )
        );
    }

    return rows;
}

/* ------------------------------------------------- info, memory, social */

/** `info.kind` per NLU intent. */
const INFO_KINDS: [string, string][] = [
    ['askTime', 'time'],
    ['askDate', 'date'],
    ['askWeather', 'weather'],
    ['howAreYou', 'wellbeing'],
    ['whoAreYou', 'identity'],
    ['whoAmI', 'whoami'],
];

function infoRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const push = (utterance: string, kind: string, origin: string) =>
        rows.push(
            makeRow(
                noisify(utterance, random),
                { name: 'info', args: { kind } },
                speakerWindow(random),
                origin
            )
        );

    for (const [intent, kind] of INFO_KINDS) {
        for (const start of startsOf(intent)) push(start, kind, `nlu:${intent}`);
    }

    const extra: [string, string][] = [
        ["t'as l'heure ?", 'time'],
        ['il est quelle heure', 'time'],
        ['on est le combien ?', 'date'],
        ['quel jour on est ?', 'date'],
        ['il fait quel temps dehors ?', 'weather'],
        ['est-ce qu il va pleuvoir ?', 'weather'],
        ['ça va ?', 'wellbeing'],
        ['comment tu vas ?', 'wellbeing'],
        ['ton nom ?', 'identity'],
        ["c'est quoi ton nom ?", 'identity'],
        ['mon nom ?', 'whoami'],
    ];
    for (const [text, kind] of extra) push(text, kind, `nlu:${kind}`);

    return rows;
}

function memoryRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const facts = [
        "je n'aime pas le cumin",
        'mon anniversaire est le 3 mai',
        'je suis végétarien',
        'on mange à 20 heures',
        "j'ai un chat qui s'appelle Marcel",
    ];
    const push = (utterance: string, action: string, text: string, origin: string) =>
        rows.push(
            makeRow(
                noisify(utterance, random),
                // An absent value is omitted, never sent as an empty string: the
                // guard drops empty strings, so training one would teach the
                // model a value we then discard.
                { name: 'memory', args: { action, ...(text ? { text } : {}) } },
                speakerWindow(random),
                origin
            )
        );

    for (const start of startsOf('remember')) {
        for (const fact of facts) push(`${start} ${fact}`, 'remember', fact, 'nlu:remember');
    }
    for (const start of startsOf('forgetMemory')) {
        push(start, 'forget', '', 'nlu:forgetMemory');
        for (const fact of facts.slice(0, 3)) {
            push(`${start} ${fact}`, 'forget', fact, 'nlu:forgetMemory');
        }
    }
    for (const fact of facts.slice(0, 3)) {
        push(`retiens que ${fact}`, 'remember', fact, 'nlu:remember');
        push(`souviens toi que ${fact}`, 'remember', fact, 'nlu:remember');
    }

    return rows;
}

function profileRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const texts = [
        ...startsOf('configureProfile'),
        'enregistre ma voix',
        'apprends ma voix',
        'je veux enregistrer ma voix',
    ];
    for (const text of texts) {
        rows.push(
            makeRow(
                noisify(text, random),
                { name: 'profile', args: {} },
                speakerWindow(random),
                'nlu:configureProfile'
            )
        );
    }
    return rows;
}

function socialRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const kinds: [string, string][] = [
        ['greet', 'greet'],
        ['thanks', 'thanks'],
        ['goodbye', 'goodbye'],
        ['confirm', 'confirm'],
        ['deny', 'deny'],
    ];
    for (const [intent, kind] of kinds) {
        for (const start of startsOf(intent)) {
            rows.push(
                makeRow(
                    noisify(start, random),
                    { name: 'social', args: { kind } },
                    speakerWindow(random),
                    `nlu:${intent}`
                )
            );
        }
    }
    // "stop" ends a conversation rather than answering it.
    for (const text of ['stop', 'ça suffit', 'laisse tomber', 'oublie']) {
        rows.push(
            makeRow(
                noisify(text, random),
                { name: 'social', args: { kind: 'stop' } },
                speakerWindow(random),
                'nlu:stop'
            )
        );
    }
    return rows;
}

function notifyRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const texts = [
        'le four sonne',
        'il faut sortir le pain',
        'la machine est terminée',
        'pense à sortir les poubelles',
    ];
    for (const text of texts) {
        for (const form of [
            `préviens moi sur mon téléphone quand ${text}`,
            `envoie moi une notification pour ${text}`,
        ]) {
            rows.push(
                makeRow(
                    noisify(form, random),
                    { name: 'notify', args: { text } },
                    speakerWindow(random),
                    'nlu:notify'
                )
            );
        }
    }
    return rows;
}

function scanRows(random: Random): DatasetRow[] {
    const rows: DatasetRow[] = [];
    const push = (utterance: string, action: string, intent: string) =>
        rows.push(
            makeRow(
                noisify(utterance, random),
                { name: 'scan', args: { action } },
                browseWindow(random),
                `nlu:${intent}`
            )
        );

    for (const start of startsOf('readLastScan')) push(start, 'read_last', 'readLastScan');
    for (const start of startsOf('saveScanToRecipes')) {
        push(start, 'save_to_recipes', 'saveScanToRecipes');
    }
    for (const text of [
        "c'est quoi le dernier document que j'ai scanné ?",
        'lis moi le document scanné',
        'enregistre la recette scannée',
        'mets la recette scannée dans mes recettes',
    ]) {
        push(
            text,
            text.includes('enregistre') || text.includes('mets') ? 'save_to_recipes' : 'read_last',
            'readLastScan'
        );
    }
    return rows;
}

/* -------------------------------------------------------- ask_llm, none */

/** The reasoning requests: what the 270M must *delegate*, not answer. */
const ASK_LLM: [string, string][] = [
    ["j'ai plus de crème fraîche, je mets quoi ?", 'substitution'],
    ['je n ai pas de vin blanc, je peux mettre quoi à la place ?', 'substitution'],
    ['ma béchamel a des grumeaux, comment faire ?', 'troubleshooting'],
    ['mon riz a accroché au fond, je fais quoi ?', 'troubleshooting'],
    ['est-ce que je mets le cumin maintenant ?', 'question'],
    ['combien de temps je cuit les oignons ?', 'question'],
    ['pourquoi on nacre le riz ?', 'explain'],
    ["c'est quoi la différence entre mijoter et bouillir ?", 'explain'],
    ["qu'est-ce que je peux cuisiner avec des poireaux et des pommes de terre ?", 'idea'],
    ['donne moi une idée de plat rapide', 'idea'],
    ['tu aimes la cuisine italienne ?', 'chitchat'],
    ['raconte moi quelque chose', 'chitchat'],
    ['par quoi je remplace le beurre dans un gâteau ?', 'substitution'],
    ["j'ai que du lait écrémé, ça marche pour la béchamel ?", 'substitution'],
    ['ma sauce a trop réduit, je fais quoi ?', 'troubleshooting'],
    ['mes crêpes collent à la poêle, pourquoi ?', 'troubleshooting'],
    ['on cuit combien de temps un poulet entier ?', 'question'],
    ['est-ce qu il faut préchauffer le four pour un gratin ?', 'question'],
    ["pourquoi il faut déglacer la poêle ?", 'explain'],
    ['ça veut dire quoi "nacrer" ?', 'explain'],
    ['je peux faire un risotto avec du riz normal ?', 'question'],
    ['quel plat je peux faire avec trois oeufs et des épinards ?', 'idea'],
];

function askLlmRows(random: Random): DatasetRow[] {
    return ASK_LLM.map(([text, reason]) =>
        makeRow(
            noisify(text, random),
            { name: 'ask_llm', args: { reason } },
            // A question about the dish only makes sense inside one.
            reason === 'idea' || reason === 'chitchat'
                ? browseWindow(random)
                : cookingWindowAt(random.int(4), random),
            'matrix:ask_llm'
        )
    );
}

/** Statements and narration: not a command, and the model must say so. */
const NOTHING: string[] = [
    'il est 8 heures',
    'je mets la table',
    "c'est bientôt l'été",
    'j ai oublié le sel',
    'on verra demain',
    'les enfants sont réveillés',
    'il pleut depuis ce matin',
    'je crois que le four est chaud',
    'j ai déjà mangé',
    'elle arrive dans dix minutes',
    'on mange dehors ce soir',
    'il fait nuit tôt en ce moment',
    'le chat dort sur le canapé',
    'je vais faire les courses demain',
    'ça sent bon dans la cuisine',
    'j ai oublié de sortir le pain',
    "c'était très bon hier",
    'il reste des pâtes au frigo',
    'on a fini de ranger',
    'le lave vaisselle tourne',
    'je préfère le thé au café',
    'il faudra penser à arroser les plantes',
    'mon frère passe dimanche',
    'ça fait longtemps que je ne suis pas allé au marché',
    'je travaille tard ce soir',
    'la recette était sur le site',
    'il y a du monde dehors',
    'je crois que j ai oublié mes clés',
];

function noneRows(random: Random): DatasetRow[] {
    return NOTHING.map((text) =>
        makeRow(
            noisify(text, random),
            { name: 'none', args: {} },
            speakerWindow(random),
            'matrix:none'
        )
    );
}

/* --------------------------------------------------------------- dataset */

/**
 * The whole corpus, deduplicated by prompt.
 *
 * A duplicate prompt is wasted compute; a duplicate prompt with **two different
 * targets** is a contradiction that would teach the model to be arbitrary, so
 * `conflictingPrompts()` reports it and `dataset.test.ts` fails on it.
 */
export function buildDataset(seed = 20260401): DatasetRow[] {
    const random = makeRandom(seed);
    const rows = [
        ...deviceCommandRows(random),
        ...deviceQueryRows(random),
        ...thermostatRows(random),
        ...deviceFunctionRows(random),
        ...timerRows(random),
        ...musicRows(random),
        ...shoppingRows(random),
        ...recipeRows(random),
        ...cookRows(random),
        ...scanRows(random),
        ...infoRows(random),
        ...memoryRows(random),
        ...profileRows(random),
        ...socialRows(random),
        ...notifyRows(random),
        ...askLlmRows(random),
        ...noneRows(random),
    ];

    const seen = new Set<string>();
    return rows.filter((row) => {
        if (seen.has(row.prompt)) return false;
        seen.add(row.prompt);
        return true;
    });
}

/** Prompts that appear more than once with different answers (must be empty). */
export function conflictingPrompts(rows: DatasetRow[]): string[] {
    const byPrompt = new Map<string, string>();
    const conflicts: string[] = [];
    for (const row of rows) {
        const known = byPrompt.get(row.prompt);
        if (known && known !== row.target) conflicts.push(row.prompt);
        else byPrompt.set(row.prompt, row.target);
    }
    return conflicts;
}

/** Rows per action, for the manifest a training run prints. */
export function datasetStats(rows: DatasetRow[]): { [action: string]: number } {
    const stats: { [action: string]: number } = {};
    for (const row of rows) stats[row.action] = (stats[row.action] ?? 0) + 1;
    return stats;
}

/** JSONL body of a corpus (one `DatasetRow` per line). */
export function toJsonl(rows: DatasetRow[]): string {
    return `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
}