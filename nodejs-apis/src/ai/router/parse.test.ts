import { parseFunctionCalls, unescape } from './parse';

/**
 * The FunctionGemma dialect.
 *
 * These fixtures are the exact shape the model's chat template produces (and
 * llama.cpp renders with `--jinja`): `<start_function_call>call:NAME{…}`, an
 * `<escape>`-wrapped string, bare numbers and booleans, one or several calls per
 * answer. They are written here, not captured from a live model yet — the P1
 * probe (`router/probe.ts`) is what replaces them with recorded answers once the
 * GGUF is in `llm/models/`.
 */
describe('parseFunctionCalls', () => {
    it('reads one call with an escaped string, a number and a boolean', () => {
        const { calls, dropped } = parseFunctionCalls(
            '<start_function_call>call:timer{action:<escape>start<escape>,minutes:8,label:<escape>les pâtes<escape>}<end_function_call>'
        );

        expect(dropped).toBe(0);
        expect(calls).toEqual([
            { name: 'timer', args: { action: 'start', minutes: 8, label: 'les pâtes' } },
        ]);
    });

    it('reads several calls of one turn, in emitted order', () => {
        const { calls } = parseFunctionCalls(
            [
                '<start_function_call>call:device_command{action:<escape>off<escape>,room:<escape>la cuisine<escape>}<end_function_call>',
                '<start_function_call>call:timer{action:<escape>start<escape>,minutes:10}<end_function_call>',
            ].join('')
        );

        expect(calls.map((call) => call.name)).toEqual(['device_command', 'timer']);
        expect(calls[0].args).toEqual({ action: 'off', room: 'la cuisine' });
        expect(calls[1].args).toEqual({ action: 'start', minutes: 10 });
    });

    it('keeps separators inside an escaped value', () => {
        const { calls } = parseFunctionCalls(
            '<start_function_call>call:device_command{action:<escape>on<escape>,device:<escape>lampe, du salon: 2ème{étage<escape>}<end_function_call>'
        );

        expect(calls[0].args).toEqual({
            action: 'on',
            device: 'lampe, du salon: 2ème{étage',
        });
    });

    it('reads booleans and a nested value', () => {
        const { calls } = parseFunctionCalls(
            '<start_function_call>call:device_command{action:<escape>on<escape>,plural:true,level:50}<end_function_call>'
        );

        expect(calls[0].args).toEqual({ action: 'on', plural: true, level: 50 });
    });

    it('accepts a call with no argument block', () => {
        const { calls, dropped } = parseFunctionCalls(
            '<start_function_call>call:none<end_function_call>'
        );

        expect(dropped).toBe(0);
        expect(calls).toEqual([{ name: 'none', args: {} }]);
    });

    it('accepts an empty argument block (an action with no parameters)', () => {
        const { calls, dropped } = parseFunctionCalls(
            '<start_function_call>call:profile{}<end_function_call>'
        );

        expect(dropped).toBe(0);
        expect(calls).toEqual([{ name: 'profile', args: {} }]);
    });

    it('drops a call cut by max_tokens instead of aborting the answer', () => {
        const { calls, dropped } = parseFunctionCalls(
            '<start_function_call>call:device_command{action:<escape>on<escape>,room:<escape>la cu'
        );

        expect(calls).toEqual([]);
        expect(dropped).toBe(1);
    });

    it('ignores text around the calls', () => {
        const { calls } = parseFunctionCalls(
            'Je m en occupe. <start_function_call>call:timer{action:<escape>list<escape>}<end_function_call>'
        );

        expect(calls).toEqual([{ name: 'timer', args: { action: 'list' } }]);
    });

    it('refuses a name that is not an action identifier', () => {
        const { calls, dropped } = parseFunctionCalls(
            '<start_function_call>call:device command{action:<escape>on<escape>}<end_function_call>'
        );

        expect(calls).toEqual([]);
        expect(dropped).toBe(1);
    });

    it('answers nothing for a plain sentence', () => {
        expect(parseFunctionCalls('bonjour')).toEqual({ calls: [], dropped: 0 });
        expect(parseFunctionCalls(undefined)).toEqual({ calls: [], dropped: 0 });
    });
});

describe('unescape', () => {
    it('removes the escape markers and keeps the text verbatim', () => {
        expect(unescape('<escape>la cuisine<escape>')).toBe('la cuisine');
        expect(unescape('<escape>a<escape> + <escape>b<escape>')).toBe('a + b');
    });

    it('drops a lone marker left by a cut value', () => {
        expect(unescape('<escape>la cu')).toBe('la cu');
    });

    it('leaves plain text alone', () => {
        expect(unescape('salon')).toBe('salon');
    });
});