import { resolveContextsOf } from './contexts';
import { Skill } from '../types';

/**
 * The registry half of the context mechanism: which skills claim the turn, and
 * what they hand to the router / the model. The providers themselves live next
 * to their skill (`skills/cook/index.ts`).
 */
describe('resolveContextsOf', () => {
    it('collects the names and prompts of the active contexts', async () => {
        const skills: Skill[] = [
            {
                id: 'a',
                contexts: [
                    { name: 'one', resolve: () => ({ active: true, prompt: 'P1' }) },
                ],
            },
            {
                id: 'b',
                contexts: [
                    { name: 'two', resolve: async () => ({ active: false }) },
                ],
            },
            {
                id: 'c',
                contexts: [
                    {
                        name: 'three',
                        resolve: async () => ({ active: true, prompt: 'P3' }),
                    },
                ],
            },
        ];

        await expect(resolveContextsOf(skills, { echoIp: '1.2.3.4' })).resolves.toEqual(
            { names: ['one', 'three'], prompts: ['P1', 'P3'] }
        );
    });

    it('skips a provider that throws instead of failing the turn', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const skills: Skill[] = [
            {
                id: 'broken',
                contexts: [
                    {
                        name: 'boom',
                        resolve: () => {
                            throw new Error('nope');
                        },
                    },
                ],
            },
            {
                id: 'ok',
                contexts: [{ name: 'fine', resolve: () => ({ active: true }) }],
            },
        ];

        const result = await resolveContextsOf(skills);

        expect(result.names).toEqual(['fine']);
        expect(error).toHaveBeenCalled();
        error.mockRestore();
    });

    it('deduplicates a context name claimed twice, keeping both prompts', async () => {
        const skills: Skill[] = [
            {
                id: 'a',
                contexts: [
                    { name: 'x', resolve: () => ({ active: true, prompt: 'one' }) },
                ],
            },
            {
                id: 'b',
                contexts: [
                    { name: 'x', resolve: () => ({ active: true, prompt: 'two' }) },
                ],
            },
        ];

        await expect(resolveContextsOf(skills)).resolves.toEqual({
            names: ['x'],
            prompts: ['one', 'two'],
        });
    });

    it('hands the turn to every provider', async () => {
        const resolve = jest.fn(() => ({ active: false }));
        await resolveContextsOf([{ id: 'a', contexts: [{ name: 'x', resolve }] }], {
            echoIp: '10.0.0.1',
            user: 'ada',
        });
        expect(resolve).toHaveBeenCalledWith({ echoIp: '10.0.0.1', user: 'ada' });
    });

    it('resolves to nothing when no skill has a context', async () => {
        await expect(resolveContextsOf([{ id: 'plain' }])).resolves.toEqual({
            names: [],
            prompts: [],
        });
    });
});