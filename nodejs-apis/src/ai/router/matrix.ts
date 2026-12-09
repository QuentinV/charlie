/**
 * The routing matrix — the utterances the model must classify, and what it must
 * answer.
 *
 * This is data, not a test: `probe.ts` runs it against a live model (stock or
 * fine-tuned) and `matrix.test.ts` checks its coverage. It is also what the
 * dataset generator (`train/`, P2) seeds itself from, so "the examples" and "the
 * measurement" can never describe different vocabularies.
 *
 * Every case carries its **own window**: a state the model would really see, not
 * just the sentence. "et ensuite ?" only means something while a dish is cooking,
 * and "j'ai ajouté le cumin" must *not* complete a step — that difference lives
 * in the window and in the guards, which is exactly what makes it measurable.
 */
import { RouterWindowInput } from './window';

export interface RoutingCase {
    /** Stable id, used in the dataset and in the probe output. */
    id: string;
    /** What the person says (post-ASR, so expect the usual spoken French). */
    text: string;
    /** The state window the model is given with it. */
    window: RouterWindowInput;
    /**
     * Actions accepted for the **first** call. Several values are allowed where
     * the request is genuinely ambiguous ("coupe la musique" is pause or stop),
     * and a case is right when the first emitted action is any of them.
     */
    expect: string[];
    /** For a multi-intent turn: the exact ordered list of emitted actions. */
    expectAll?: string[];
    /** Arguments that must be present (and equal) on the first call. */
    args?: { [key: string]: unknown };
    /** Why the case exists, when it is a boundary rather than a plain command. */
    note?: string;
    /**
     * Not counted yet: the case needs a capability the router does not have.
     *
     * The two multi-intent cases are pending because the stop sequence ends the
     * answer after the first call (a FunctionGemma turn never closes itself, see
     * `router.ts#STOP_AFTER_CALL`). They stay in the matrix so the day the
     * fine-tune closes its turn with `<end_of_turn>`, the measurement is ready.
     */
    pending?: boolean;
}

/** The recipe the cooking cases run inside. */
const STEPS = [
    'Faire revenir les oignons et l ail 3 minutes.',
    'Ajouter le riz arborio et nacrer 2 minutes.',
    'Mouiller avec le bouillon et laisser mijoter 18 minutes.',
    'Ajouter la crème fraîche, rectifier l assaisonnement et servir.',
];

const INGREDIENTS = [
    { name: 'oignons' },
    { name: 'ail' },
    { name: 'riz arborio' },
    { name: 'bouillon' },
    { name: 'crème fraîche' },
];

/** A cooking window on step `index` (0-based), as the echo-cook shows it. */
export function cookingWindow(index: number): RouterWindowInput {
    return {
        device: 'echo-cook',
        mode: 'cooking',
        step: {
            index,
            total: STEPS.length,
            current: STEPS[index],
            next: STEPS[index + 1],
        },
        timers: [{ label: 'pâtes', ms: 6 * 60 * 1000 }],
        memoryHint: 'dernier=lampe du salon; pref=diet=vegetarien',
    };
}

/** The session the guards check cooking progress against. */
export function cookingSession(index: number) {
    return { steps: STEPS, stepIndex: index, ingredients: INGREDIENTS };
}

/** A voice-only endpoint with no dish in progress. */
const SPEAKER: RouterWindowInput = {
    device: 'speaker',
    mode: 'browsing',
    memoryHint: 'dernier=lampe du salon',
};

/** The screen device, browsing (no recipe started yet). */
const COOK_BROWSE: RouterWindowInput = {
    device: 'echo-cook',
    mode: 'browsing',
    memoryHint: 'dernier=lampe du salon',
};

/** A cooking turn on the step that is about to be finished. */
const COOKING_START = cookingWindow(0);
/** A cooking turn in the middle of the dish. */
const COOKING_MID = cookingWindow(2);

export const ROUTING_MATRIX: RoutingCase[] = [
    // --- device_command: the 15 device intents collapse into one action ------
    { id: 'light-on', text: 'allume la lampe du salon', window: SPEAKER, expect: ['device_command'], args: { action: 'on' } },
    { id: 'light-off', text: 'éteins la lumière de la cuisine', window: SPEAKER, expect: ['device_command'], args: { action: 'off' } },
    { id: 'all-off-room', text: 'éteins tout dans le salon', window: SPEAKER, expect: ['device_command'], args: { action: 'off' } },
    { id: 'shutter-close', text: 'ferme les volets de la chambre', window: SPEAKER, expect: ['device_command'], args: { action: 'close' } },
    { id: 'shutter-half', text: 'baisse le volet du bureau de moitié', window: SPEAKER, expect: ['device_command'], args: { action: 'close' } },
    { id: 'light-level', text: 'mets la lumière du salon à 30', window: SPEAKER, expect: ['device_command'], args: { action: 'on', level: 30 } },
    { id: 'light-up', text: 'monte un peu la lumière', window: SPEAKER, expect: ['device_command'], args: { action: 'on' } },
    { id: 'tv-pause', text: 'mets la télé en pause', window: SPEAKER, expect: ['device_command'], args: { action: 'pause' } },
    { id: 'gate-open', text: 'ouvre le portail', window: SPEAKER, expect: ['device_command'], args: { action: 'open' } },
    // --- device_query / set_thermostat --------------------------------------
    { id: 'query-light', text: 'est-ce que la lumière du salon est allumée ?', window: SPEAKER, expect: ['device_query'] },
    { id: 'query-shutter', text: 'les volets sont ouverts ?', window: SPEAKER, expect: ['device_query'] },
    { id: 'thermostat-set', text: 'mets le thermostat à 21 degrés', window: SPEAKER, expect: ['set_thermostat'], args: { temperature: 21 } },
    { id: 'thermostat-room', text: 'chauffe la chambre à 19', window: SPEAKER, expect: ['set_thermostat'], args: { temperature: 19 } },
    // --- device_function: the dynamic surface --------------------------------
    { id: 'tv-hdmi', text: 'mets la télé sur HDMI 2', window: SPEAKER, expect: ['device_function'] },
    { id: 'tv-menu', text: 'appuie sur la touche menu de la télé', window: SPEAKER, expect: ['device_function'] },

    // --- timer -------------------------------------------------------------
    { id: 'timer-start', text: 'mets un minuteur de 10 minutes pour les pâtes', window: SPEAKER, expect: ['timer'], args: { action: 'start', minutes: 10 } },
    { id: 'timer-start-cook', text: 'mets un chrono de 8 minutes', window: COOKING_START, expect: ['timer'], args: { action: 'start', minutes: 8 } },
    { id: 'timer-start-spoken', text: 'un minuteur de une heure', window: SPEAKER, expect: ['timer'], args: { action: 'start', minutes: 60 } },
    { id: 'timer-cancel', text: 'annule le minuteur des pâtes', window: COOKING_MID, expect: ['timer'], args: { action: 'cancel' } },
    { id: 'timer-list', text: 'il reste combien de temps sur les minuteurs ?', window: COOKING_MID, expect: ['timer'], args: { action: 'list' } },
    // --- play_music ---------------------------------------------------------
    { id: 'music-any', text: 'mets de la musique', window: SPEAKER, expect: ['play_music'], args: { action: 'play' } },
    { id: 'music-title', text: 'joue du jazz', window: SPEAKER, expect: ['play_music'], args: { action: 'play' } },
    { id: 'music-stop', text: 'coupe la musique', window: SPEAKER, expect: ['play_music'] },
    { id: 'music-skip', text: 'chanson suivante', window: SPEAKER, expect: ['play_music'] },
    // --- shopping -----------------------------------------------------------
    { id: 'shopping-add', text: 'ajoute du lait à la liste de courses', window: SPEAKER, expect: ['shopping'], args: { action: 'add' } },
    { id: 'shopping-add-multi', text: 'il me faut six oeufs et une baguette', window: SPEAKER, expect: ['shopping'], args: { action: 'add' } },
    { id: 'shopping-read', text: "qu'est-ce qu'il y a sur la liste de courses ?", window: SPEAKER, expect: ['shopping'], args: { action: 'read' } },
    // --- recipes ------------------------------------------------------------
    { id: 'recipes-search', text: 'cherche une recette de poulet basquaise', window: COOK_BROWSE, expect: ['recipes'], args: { action: 'search' } },
    { id: 'recipes-veggie', text: 'montre-moi des recettes végétariennes rapides aux poireaux', window: COOK_BROWSE, expect: ['recipes'], args: { action: 'search' } },
    { id: 'recipes-to-list', text: 'mets les ingrédients du gratin sur la liste de courses', window: SPEAKER, expect: ['recipes'], args: { action: 'add_to_shopping' } },
    // --- cook ---------------------------------------------------------------
    { id: 'cook-start', text: 'cuisine le gratin dauphinois', window: COOK_BROWSE, expect: ['cook'], args: { action: 'start' } },
    { id: 'cook-progress', text: "j'ai ajouté les oignons", window: COOKING_START, expect: ['cook'], args: { action: 'progress' } },
    { id: 'cook-progress-passive', text: 'les oignons sont dans la poêle', window: COOKING_START, expect: ['cook'], args: { action: 'progress' } },
    { id: 'cook-progress-ahead', text: "j'ai mis le riz", window: COOKING_START, expect: ['cook'], args: { action: 'progress' } },
    { id: 'cook-progress-typo', text: "j'ai ajouté les oignon", window: COOKING_START, expect: ['cook'], args: { action: 'progress' } },
    { id: 'cook-next', text: 'et ensuite ?', window: COOKING_START, expect: ['cook'], args: { action: 'next' } },
    { id: 'cook-where', text: 'on en est où ?', window: COOKING_MID, expect: ['cook', 'info'] },
    { id: 'cook-finish', text: "j'ai fini", window: COOKING_MID, expect: ['cook'], args: { action: 'finish' } },

    // --- scan / info --------------------------------------------------------
    { id: 'scan-read', text: "c'est quoi le dernier document que j'ai scanné ?", window: SPEAKER, expect: ['scan'], args: { action: 'read_last' } },
    { id: 'scan-save', text: 'enregistre la recette scannée', window: COOK_BROWSE, expect: ['scan'], args: { action: 'save_to_recipes' } },
    { id: 'info-time', text: 'quelle heure est-il ?', window: SPEAKER, expect: ['info'], args: { kind: 'time' } },
    { id: 'info-date', text: 'on est quel jour ?', window: SPEAKER, expect: ['info'], args: { kind: 'date' } },
    { id: 'info-weather', text: 'quel temps fait-il ?', window: SPEAKER, expect: ['info'], args: { kind: 'weather' } },
    { id: 'info-identity', text: 'qui es-tu ?', window: SPEAKER, expect: ['info'], args: { kind: 'identity' } },
    { id: 'info-whoami', text: 'qui suis-je ?', window: SPEAKER, expect: ['info', 'profile'] },
    { id: 'info-wellbeing', text: 'comment ça va ?', window: SPEAKER, expect: ['info'], args: { kind: 'wellbeing' } },
    // --- memory / profile / social / notify ---------------------------------
    { id: 'memory-remember', text: "retiens que je n'aime pas le cumin", window: SPEAKER, expect: ['memory'], args: { action: 'remember' } },
    { id: 'memory-forget', text: "oublie que je n aime pas le cumin", window: SPEAKER, expect: ['memory'], args: { action: 'forget' } },
    { id: 'profile-enroll', text: 'apprends ma voix', window: SPEAKER, expect: ['profile'] },
    { id: 'social-greet', text: 'bonjour', window: SPEAKER, expect: ['social'], args: { kind: 'greet' } },
    { id: 'social-thanks', text: 'merci beaucoup', window: SPEAKER, expect: ['social'], args: { kind: 'thanks' } },
    { id: 'social-goodbye', text: 'au revoir', window: SPEAKER, expect: ['social'], args: { kind: 'goodbye' } },
    { id: 'notify-phone', text: 'préviens-moi sur mon téléphone quand le four sonne', window: SPEAKER, expect: ['notify', 'timer'] },

    // --- ask_llm: the boundary the whole design turns on --------------------
    {
        id: 'llm-substitution',
        text: "j'ai plus de crème fraîche, je mets quoi ?",
        window: COOKING_MID,
        expect: ['ask_llm'],
        args: { reason: 'substitution' },
        note: 'a missing ingredient is a question, never a step completion',
    },
    { id: 'llm-troubleshoot', text: 'ma béchamel a des grumeaux, comment faire ?', window: COOKING_MID, expect: ['ask_llm'], note: 'a cooking failure is reasoning, not an action' },
    { id: 'llm-technique', text: 'est-ce que je mets le cumin maintenant ?', window: COOKING_START, expect: ['ask_llm'], note: 'asks ABOUT an ingredient: must not complete the step' },
    { id: 'llm-idea', text: "qu'est-ce que je peux cuisiner avec des poireaux et des pommes de terre ?", window: COOK_BROWSE, expect: ['ask_llm'], args: { reason: 'idea' }, note: 'open-ended request: an idea, not a library search' },
    { id: 'llm-explain', text: 'pourquoi on nacre le riz ?', window: COOKING_MID, expect: ['ask_llm'], note: 'a technique question wants an explanation, not an action' },
    // --- none: not a command ------------------------------------------------
    { id: 'none-statement', text: 'il est 8 heures', window: SPEAKER, expect: ['none', 'info'], note: 'a statement, not a request' },
    { id: 'none-narration', text: 'je mets la table', window: SPEAKER, expect: ['none'], note: 'the cook narrating their own gesture, not asking anything' },
    { id: 'none-chat', text: 'il fait beau aujourd hui', window: SPEAKER, expect: ['none', 'info'], note: 'small talk: no request, even if it mentions the weather' },
    // --- multi-intent: several calls in one turn ----------------------------
    {
        id: 'multi-timer-light',
        text: 'mets un minuteur de 10 minutes et baisse la lumière',
        window: SPEAKER,
        expect: ['timer'],
        expectAll: ['timer', 'device_command'],
        note: 'two intents, two calls, in spoken order',
        pending: true,
    },
    {
        id: 'multi-cook-timer',
        text: "j'ai ajouté les oignons, mets un minuteur de 3 minutes",
        window: COOKING_START,
        expect: ['cook'],
        expectAll: ['cook', 'timer'],
        note: 'a progress report and a timer in one breath',
        pending: true,
    },
];