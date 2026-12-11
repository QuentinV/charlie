import { RestApiHandler, RestApis } from '../types';
import { ask } from './flow';
import { suggest } from './nlu/suggest.logic';
import { completionSources } from './nlu/suggest.sources';

/** How many completions the chat input asks for, at most. */
const MAX_SUGGESTIONS = 8;

const routes: RestApis = {
    'assistant/chat': {
        post: {
            // The answer is a plain string; the handler type only allows
            // `void | object`, hence the cast on the returned promise.
            handler: (async ({ body }) =>
                ask(body.message, {
                    screen:
                        typeof body?.screen === 'string'
                            ? body.screen
                            : undefined,
                })) as RestApiHandler,
            description: 'Chat with assistant',
        },
    },
    /**
     * Completions for the chat input: what the house already knows, ranked by what
     * the person is most likely to mean (`nlu/suggest.logic.ts`). Nothing is
     * generated — every row is a sentence from the corpus or a name in the house.
     */
    'assistant/suggest': {
        get: {
            handler: (async ({ query }) => ({
                suggestions: suggest(
                    String(query?.q ?? ''),
                    await completionSources(),
                    Math.min(Number(query?.limit) || 5, MAX_SUGGESTIONS)
                ),
            })) as RestApiHandler,
            description: 'Completions for the chat input',
            querySchema: {
                q: 'What is being typed',
                limit: `How many (default 5, max ${MAX_SUGGESTIONS})`,
            },
        },
    },
};

export default routes;

