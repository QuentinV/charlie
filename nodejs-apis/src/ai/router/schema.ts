/**
 * The router's action vocabulary — the ONE definition everything else derives
 * from.
 *
 * The LLM tier is a single fine-tuned FunctionGemma-270M that answers every
 * utterance with one (or several) tool calls. It replaces the rule-based NLU
 * (`ai/nlu/intents.yml`) and the agentic tool loop in one move, so this table is
 * what used to be three registries:
 *
 *   * the tools JSON sent to the model (`routerTools()`),
 *   * the whitelist the parser validates against (`ROUTER_ACTION_NAMES`),
 *   * the label space of the training dataset (`routerVocabulary()`).
 *
 * Two hard rules keep a 270M model usable:
 *
 *   1. **Nothing the model cannot see.** No device id, no entity name, no
 *      provider function: the model emits *what the user said* (`room: "la
 *      cuisine"`) and the TypeScript side resolves it (`dispatch.ts`, reusing
 *      the device action's Fuse matching). A dynamic surface — a gateway
 *      function, a plugin tool — is reached through `device_function` or
 *      `ask_llm`, never through an enumerated schema.
 *   2. **The descriptions are part of the cached prompt prefix.** They are
 *      rendered by the model's chat template on every request, so the whole
 *      table must stay byte-stable and terse: on a 2-core CPU every 100 extra
 *      tokens of schema is ~0.8 s of cold prefill (see `window.ts`).
 *
 * Wording is French, like the utterances and the rest of the assistant.
 */
import { LlmChatCompletionsTools } from '../llm.types';

/** Type of one parameter, in the JSON-Schema sense the template renders. */
export type RouterParamType = 'string' | 'number' | 'boolean';

export interface RouterParam {
    type: RouterParamType;
    /** Closed vocabulary: the model can only emit one of these values. */
    enum?: string[];
    /** One short line. It is prefilled on every turn, so it pays for itself. */
    description?: string;
    required?: boolean;
}

export interface RouterAction {
    name: string;
    description: string;
    params?: { [name: string]: RouterParam };
}

/**
 * The action table, in a fixed order (the tools JSON keeps it, which is what
 * makes the prompt prefix byte-stable and the KV cache reusable).
 *
 * `ask_llm` is the old "agentic fallback" as a tool: a 270M model decides *that*
 * a question needs reasoning, and the 4B (`ai/llm.ts#chat`) does the reasoning
 * with its own tool loop. `none` says "this is not a command" — the pipeline
 * then decides (a follow-up, small talk, nothing).
 */
export const ROUTER_ACTIONS: RouterAction[] = [
    {
        name: 'device_command',
        description:
            'Allumer, eteindre, ouvrir, fermer, mettre en pause ou regler le niveau d un appareil de la maison.',
        params: {
            room: { type: 'string', description: 'Piece, si elle est citee.' },
            device: { type: 'string', description: 'Nom de l appareil, si cite.' },
            type: {
                type: 'string',
                enum: ['light', 'shutter', 'tv', 'switch', 'sprinkler', 'thermostat'],
                description: 'Type d appareil, si cite.',
            },
            plural: {
                type: 'boolean',
                description: 'Vrai pour tous les appareils du type ou de la piece.',
            },
            action: {
                type: 'string',
                enum: ['on', 'off', 'pause', 'open', 'close'],
                required: true,
                description: 'Mouvement demande.',
            },
            level: {
                type: 'number',
                description: 'Valeur demandee en pourcentage.',
            },
            delta: {
                type: 'string',
                enum: ['slightly', 'strongly'],
                description: 'un peu / beaucoup.',
            },
        },
    },
    {
        name: 'device_query',
        description: 'Demander l etat d un appareil.',
        params: {
            room: { type: 'string', description: 'Piece, si elle est citee.' },
            device: { type: 'string', description: 'Nom de l appareil, si cite.' },
            type: {
                type: 'string',
                enum: ['light', 'shutter', 'tv', 'switch', 'sprinkler', 'thermostat', 'sensor'],
                description: 'Type d appareil, si cite.',
            },
        },
    },
    {
        name: 'set_thermostat',
        description: 'Regler la temperature de consigne d un thermostat.',
        params: {
            room: { type: 'string', description: 'Piece, si elle est citee.' },
            device: { type: 'string', description: 'Nom de l appareil, si cite.' },
            temperature: {
                type: 'number',
                required: true,
                description: 'Temperature demandee en degres.',
            },
        },
    },
    {
        name: 'device_function',
        description:
            'Commande propre a un appareil (touche de telecommande, fonction additionnelle).',
        params: {
            device: {
                type: 'string',
                required: true,
                description: 'Nom de l appareil.',
            },
            function: {
                type: 'string',
                required: true,
                description: 'Nom de la fonction, tel que l utilisateur l a dit.',
            },
            value: { type: 'string', description: 'Valeur eventuelle.' },
        },
    },
    {
        name: 'timer',
        description: 'Minuteur de cuisine: lancer, annuler ou lister.',
        params: {
            action: {
                type: 'string',
                enum: ['start', 'cancel', 'list'],
                required: true,
                description: 'Lancer, annuler ou lister.',
            },
            minutes: { type: 'number', description: 'Duree en minutes.' },
            label: {
                type: 'string',
                description: 'Nom du minuteur, si donne (ex: les pates).',
            },
        },
    },
    {
        name: 'play_music',
        description: 'Lancer ou piloter de la musique.',
        params: {
            action: {
                type: 'string',
                enum: ['play', 'pause', 'resume', 'stop', 'skip'],
                required: true,
                description: 'Commande de lecture.',
            },
            query: {
                type: 'string',
                description: 'Titre, artiste ou style demande.',
            },
        },
    },
    {
        name: 'shopping',
        description: 'Ajouter a la liste de courses ou lire la liste.',
        params: {
            action: {
                type: 'string',
                enum: ['add', 'read'],
                required: true,
                description: 'Ajouter ou lire.',
            },
            items: {
                type: 'string',
                description: 'Ce qu il faut acheter, avec les quantites.',
            },
        },
    },
    {
        name: 'recipes',
        description:
            'Chercher une recette, ou mettre ses ingredients sur la liste de courses.',
        params: {
            action: {
                type: 'string',
                enum: ['search', 'add_to_shopping'],
                required: true,
                description: 'Chercher ou ajouter a la liste.',
            },
            query: { type: 'string', description: 'Nom ou sujet de la recette.' },
        },
    },
    {
        name: 'cook',
        description:
            'Pendant la cuisson d une recette: commencer, signaler une etape, lire la suite, terminer.',
        params: {
            action: {
                type: 'string',
                enum: ['start', 'progress', 'next', 'finish'],
                required: true,
                description: 'Etape de la cuisson.',
            },
            ingredient: {
                type: 'string',
                description: 'Ingredient que l utilisateur vient d utiliser.',
            },
            step: { type: 'number', description: 'Numero d etape demande.' },
            query: { type: 'string', description: 'Recette a cuisiner pour start.' },
        },
    },
    {
        name: 'scan',
        description:
            'Document scanne: dire le dernier lu, ou enregistrer la recette scannee.',
        params: {
            action: {
                type: 'string',
                enum: ['read_last', 'save_to_recipes'],
                required: true,
                description: 'Lire ou enregistrer.',
            },
        },
    },
    {
        name: 'info',
        description: 'Question simple a reponse immediate: heure, date, meteo, identite.',
        params: {
            kind: {
                type: 'string',
                enum: ['time', 'date', 'weather', 'whoami', 'identity', 'wellbeing'],
                required: true,
                description: 'Sujet de la question.',
            },
        },
    },
    {
        name: 'memory',
        description: 'Retenir ou oublier une information sur l utilisateur.',
        params: {
            action: {
                type: 'string',
                enum: ['remember', 'forget'],
                required: true,
                description: 'Retenir ou oublier.',
            },
            text: {
                type: 'string',
                description: 'L information a retenir ou a oublier.',
            },
        },
    },
    {
        name: 'profile',
        // No `action` parameter: the only thing this action does is start the
        // voice enrolment, and a one-value enum would cost prompt tokens to say
        // what the tool name already says.
        description: 'Enregistrer la voix d une personne (qui suis-je, apprends ma voix).',
    },
    {
        name: 'social',
        description:
            'Politesse et reponses courtes: bonjour, merci, au revoir, oui, non, stop.',
        params: {
            kind: {
                type: 'string',
                enum: ['greet', 'thanks', 'goodbye', 'confirm', 'deny', 'stop'],
                required: true,
                description: 'Type de reponse.',
            },
        },
    },
    {
        name: 'notify',
        description: 'Envoyer une notification au telephone de l utilisateur.',
        params: {
            text: {
                type: 'string',
                required: true,
                description: 'Message a envoyer.',
            },
            title: { type: 'string', description: 'Titre du message.' },
        },
    },
    {
        name: 'ask_llm',
        description:
            'La demande exige un raisonnement: question ouverte, explication, substitution d ingredient, depannage, idee de recette, conversation.',
        params: {
            reason: {
                type: 'string',
                enum: [
                    'question',
                    'explain',
                    'substitution',
                    'troubleshooting',
                    'idea',
                    'chitchat',
                ],
                required: true,
                description: 'Nature de la demande.',
            },
        },
        // No `summary` parameter: the fallback already receives the utterance
        // itself, and asking a 270M to paraphrase it costs tokens to produce
        // something the 4B then ignores.
    },
    {
        name: 'none',
        description: 'Aucune action: la phrase ne demande rien de faisable.',
    },
];

/** Every action name, in table order (the parser's whitelist). */
export const ROUTER_ACTION_NAMES: string[] = ROUTER_ACTIONS.map(
    (action) => action.name
);

/**
 * The action declared under `name`, or `undefined` (an unknown tool name).
 *
 * The model occasionally namespaces a call (`light:play_music`, `tools:timer`) —
 * the Gemma dialect allows it and a small model uses it when the utterance
 * mentions a category. The last segment is accepted when it is a declared action;
 * anything else is still an unknown tool, so nothing invented can be dispatched.
 */
export function findAction(name?: string | null): RouterAction | undefined {
    const clean = String(name ?? '').trim();
    if (!clean) return undefined;

    const exact = ROUTER_ACTIONS.find((action) => action.name === clean);
    if (exact) return exact;

    const last = clean.split(':').pop() ?? '';
    return ROUTER_ACTIONS.find((action) => action.name === last);
}

/**
 * The table as the OpenAI-style tool list `llama-server` renders with `--jinja`.
 *
 * The router sends this exact array on every request: the rendered declarations
 * are the cached half of the prompt, so any change here costs a re-prefill on
 * the next turn and invalidates the training dataset's schema.
 */
export function routerTools(): LlmChatCompletionsTools[] {
    return ROUTER_ACTIONS.map((action) => {
        const entries = Object.entries(action.params ?? {});
        const properties = entries.reduce((prev, [name, param]) => {
            prev[name] = {
                type: param.type,
                ...(param.enum ? { enum: param.enum } : {}),
                ...(param.description ? { description: param.description } : {}),
            };
            return prev;
        }, {} as { [name: string]: any });

        return {
            type: 'function',
            function: {
                name: action.name,
                description: action.description,
                parameters: {
                    type: 'object',
                    properties,
                    required: entries
                        .filter(([, param]) => param.required)
                        .map(([name]) => name),
                },
            },
        };
    });
}

/**
 * The label space of the training dataset.
 *
 * `gen_dataset.py` — the build tool under `train/`, never a service — writes its
 * examples against this, so the dataset, the prompt and the parser cannot drift
 * apart when an action gains a parameter.
 */
export function routerVocabulary(): {
    action: string;
    description: string;
    params: {
        name: string;
        type: RouterParamType;
        enum?: string[];
        required: boolean;
    }[];
}[] {
    return ROUTER_ACTIONS.map((action) => ({
        action: action.name,
        description: action.description,
        params: Object.entries(action.params ?? {}).map(([name, param]) => ({
            name,
            type: param.type,
            ...(param.enum ? { enum: param.enum } : {}),
            required: param.required === true,
        })),
    }));
}

/**
 * The static instruction block — the other half of the cached prefix.
 *
 * It says only what the action table cannot: that a turn may hold several
 * intents, and that an unreported parameter must stay empty so the memory fills
 * it (a 270M model is good at *deciding to omit*, bad at *recalling*). It must
 * never hold volatile content, or every turn would re-prefill.
 */
export const ROUTER_INSTRUCTIONS = [
    'Tu es le routeur d actions de Charlie, un assistant de maison.',
    'Choisis les outils qui correspondent a la demande, avec les valeurs dites par la personne.',
    'Une intention = un appel. Plusieurs intentions dans une phrase = plusieurs appels.',
    'N invente aucune valeur: si un parametre n a pas ete dit, ne le mets pas.',
    'Si la demande demande un raisonnement ou une explication, utilise ask_llm.',
    'Si la phrase ne demande rien de faisable, utilise none.',
].join('\n');