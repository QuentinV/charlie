import {
    ROUTER_ACTIONS,
    ROUTER_ACTION_NAMES,
    ROUTER_INSTRUCTIONS,
    findAction,
    routerTools,
    routerVocabulary,
} from './schema';

/**
 * The action table is the single source of the prompt, the parser's whitelist and
 * the training labels, so its invariants are worth a test: a duplicate name, an
 * action with no description or a required parameter that does not exist would
 * silently degrade the model instead of failing.
 */
describe('ROUTER_ACTIONS', () => {
    it('is the reduced vocabulary the NLU and the MCP tools collapse into', () => {
        // 17 actions, not the 39 intents + 43 actions + 22 MCP tools it
        // replaces. `wait` is deliberately absent: it is a *blocking* delay for
        // automation action nodes, and a spoken turn must never block.
        expect(ROUTER_ACTION_NAMES).toHaveLength(17);
        expect(new Set(ROUTER_ACTION_NAMES).size).toBe(17);
        expect(ROUTER_ACTION_NAMES).not.toContain('wait');
    });

    it('declares the actions the pipeline relies on', () => {
        for (const name of [
            'device_command',
            'device_query',
            'device_function',
            'set_thermostat',
            'timer',
            'play_music',
            'shopping',
            'recipes',
            'cook',
            'scan',
            'info',
            'memory',
            'profile',
            'social',
            'notify',
            'ask_llm',
            'none',
        ]) {
            expect(ROUTER_ACTION_NAMES).toContain(name);
        }
    });

    it('describes every action, briefly', () => {
        for (const action of ROUTER_ACTIONS) {
            expect(action.description.length).toBeGreaterThan(10);
            // The descriptions are prefilled on every turn: a paragraph would be
            // paid on every voice command.
            expect(action.description.length).toBeLessThan(170);
        }
    });

    it('gives every enum at least two values and a description to each param', () => {
        for (const action of ROUTER_ACTIONS) {
            for (const [name, param] of Object.entries(action.params ?? {})) {
                if (param.enum) {
                    expect(param.enum.length).toBeGreaterThan(1);
                }
                expect(param.description).toBeTruthy();
            }
        }
    });

    it('finds an action by exact name only', () => {
        expect(findAction('timer')?.name).toBe('timer');
        expect(findAction('Timer')).toBeUndefined();
        expect(findAction('')).toBeUndefined();
        expect(findAction(undefined)).toBeUndefined();
    });
});

describe('routerTools', () => {
    it('produces one tool per action, in table order', () => {
        const tools = routerTools();

        expect(tools).toHaveLength(ROUTER_ACTIONS.length);
        expect(tools.map((tool) => tool.function?.name)).toEqual(
            ROUTER_ACTION_NAMES
        );
        expect(tools[0].type).toBe('function');
    });

    it('carries the closed vocabulary and the required list the template renders', () => {
        const timer = routerTools().find(
            (tool) => tool.function?.name === 'timer'
        );

        expect(timer?.function?.parameters.required).toEqual(['action']);
        expect(timer?.function?.parameters.properties.action.enum).toEqual([
            'start',
            'cancel',
            'list',
        ]);
    });

    it('is byte-stable across calls (the KV cache depends on it)', () => {
        expect(JSON.stringify(routerTools())).toBe(JSON.stringify(routerTools()));
    });

    it('stays small enough to prefill on a 2-core CPU', () => {
        // ~1 token per 4 characters: the whole schema must stay well under the
        // budget the window comments describe.
        expect(JSON.stringify(routerTools()).length).toBeLessThan(9000);
    });
});

describe('routerVocabulary', () => {
    it('mirrors the table, required flags included', () => {
        const vocabulary = routerVocabulary();
        const timer = vocabulary.find((entry) => entry.action === 'timer');
        const action = timer?.params.find((param) => param.name === 'action');

        expect(vocabulary).toHaveLength(ROUTER_ACTIONS.length);
        expect(action?.required).toBe(true);
        expect(action?.enum).toEqual(['start', 'cancel', 'list']);
    });
});

describe('ROUTER_INSTRUCTIONS', () => {
    it('is static and mentions the two rules the table cannot express', () => {
        expect(ROUTER_INSTRUCTIONS).toContain('plusieurs appels');
        expect(ROUTER_INSTRUCTIONS).toContain('ask_llm');
        expect(ROUTER_INSTRUCTIONS).not.toContain('UTILISATEUR');
    });
});