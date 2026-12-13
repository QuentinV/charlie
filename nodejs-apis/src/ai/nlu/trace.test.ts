import {
    describeContexts,
    describeFocus,
    describeRouterVerdict,
    describeTurn,
    describeWorkspaces,
    traceEnabled,
} from './trace';

/**
 * The trace is what makes the context observable: one line per turn, and the
 * refusal reasons the pipeline would otherwise swallow.
 */
describe('context trace formatting', () => {
    it('summarises a focus', () => {
        expect(describeFocus(undefined)).toBe('-');
        expect(describeFocus({})).toBe('-');
        expect(
            describeFocus({
                workspace: 'shopping',
                screen: 'shopping',
                lastIntent: 'addShoppingItem',
                lastSlots: { text: 'lait' },
            })
        ).toBe(
            'ws=shopping screen=shopping lastIntent=addShoppingItem lastSlots=text'
        );
    });

    it('summarises the active contexts, focus bag included', () => {
        expect(describeContexts([], undefined, undefined)).toBe('[] ctxWs=-');
        expect(
            describeContexts(['shopping'], 'shopping', { text: 'lait' })
        ).toBe('[shopping] ctxWs=shopping focus={text}');
    });

    it('names the workspace mismatch instead of a bare dash', () => {
        // The state a real log hid: the conversation is about recipes, and no
        // context answers for that workspace.
        expect(describeWorkspaces(undefined, 'recipes')).toBe(
            'ctxWs=- (focus ws=recipes)'
        );
        expect(describeWorkspaces('shopping', 'shopping')).toBe('ctxWs=shopping');
        expect(describeWorkspaces(undefined, undefined)).toBe('ctxWs=-');
        expect(describeContexts([], undefined, undefined, 'recipes')).toBe(
            '[] ctxWs=- (focus ws=recipes)'
        );
    });

    it('names the router refusal instead of hiding it', () => {
        expect(describeRouterVerdict(undefined)).toBe('-');
        expect(
            describeRouterVerdict({
                accepted: true,
                workspace: 'shopping',
                score: 0.82,
                margin: 0.63,
            })
        ).toBe('shopping 0.82/0.63');
        expect(
            describeRouterVerdict({ accepted: false, reason: 'no-model' })
        ).toBe('refus(no-model)');
        expect(
            describeRouterVerdict({
                accepted: false,
                reason: 'low-margin',
                workspace: 'devices',
                score: 0.55,
                margin: 0.04,
            })
        ).toBe('refus(low-margin:devices 0.55/0.04)');
    });

    it('writes one line per turn', () => {
        expect(
            describeTurn({
                text: 'coche le lait',
                via: 'intent',
                intent: 'takeShoppingItem',
                contexts: ['shopping'],
                workspace: 'shopping',
                focus: { workspace: 'shopping' },
            })
        ).toBe(
            '"coche le lait" | via=intent | intent=takeShoppingItem | ' +
                'contexts=[shopping] | ctxWs=shopping | focus(ws=shopping) | ' +
                'router=-'
        );
    });

    it('reports the trigger that won, and its score', () => {
        const base = {
            text: 'ajoute du lait',
            via: 'intent',
            intent: 'addShoppingItem',
            contexts: [],
            focus: { workspace: 'shopping' },
        };

        // Nothing asked for the match: the line is unchanged, so every trace
        // written before this field still parses.
        expect(describeTurn(base)).toBe(
            '"ajoute du lait" | via=intent | intent=addShoppingItem | ' +
                'contexts=[] | ctxWs=- | focus(ws=shopping) | router=-'
        );

        // A fuzzy win is visible — the signature of a phrasing nobody declared.
        expect(
            describeTurn({ ...base, match: { trigger: 'ajoute des', score: 0.78 } })
        ).toBe(
            '"ajoute du lait" | via=intent | intent=addShoppingItem | ' +
                'contexts=[] | ctxWs=- | match=<ajoute des> 0.78 | ' +
                'focus(ws=shopping) | router=-'
        );
    });

    it('turns the detail on only with NLU_TRACE', () => {
        const before = process.env.NLU_TRACE;
        try {
            delete process.env.NLU_TRACE;
            expect(traceEnabled()).toBe(false);
            process.env.NLU_TRACE = '1';
            expect(traceEnabled()).toBe(true);
            process.env.NLU_TRACE = 'off';
            expect(traceEnabled()).toBe(false);
        } finally {
            if (before === undefined) delete process.env.NLU_TRACE;
            else process.env.NLU_TRACE = before;
        }
    });
});