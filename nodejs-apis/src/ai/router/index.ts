/**
 * The router's public surface.
 *
 * One import path for the turn pipeline: the action table (`schema`), the prompt
 * window (`window`), the dialect parser (`parse`), the post-checks (`guards`),
 * the executor bridge (`dispatch`) and the orchestration (`router`).
 *
 * `schema`, `window`, `parse` and `guards` are pure — they are the part a test
 * can drive with no model, no database and no socket.
 */
export * from './schema';
export * from './window';
export * from './parse';
export * from './guards';
export * from './dispatch';
export * from './router';