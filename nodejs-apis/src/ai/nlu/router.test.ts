import { classifyWithModel, classifyWorkspace, explainWorkspace, RouterModel } from './router';
import {
    foldRouterText,
    ROUTER_VOCAB,
    routerFeatures,
} from './router.features';

describe('router features', () => {
    it('folds accents, case and punctuation', () => {
        expect(foldRouterText('Coche le LAIT !')).toBe('coche le lait');
        expect(foldRouterText('Lumière du salon')).toBe('lumiere du salon');
        expect(foldRouterText('  ')).toBe('');
    });

    it('is deterministic and bounded by the vocabulary', () => {
        const a = routerFeatures('coche le lait');
        expect(a).toEqual(routerFeatures('coche le lait'));
        expect(a.length).toBeGreaterThan(0);
        for (const id of a) {
            expect(id).toBeGreaterThanOrEqual(0);
            expect(id).toBeLessThan(ROUTER_VOCAB);
        }
        expect(routerFeatures('')).toEqual([]);
    });
});

describe('router classification', () => {
    /** A tiny model where the features of "coche le lait" mean shopping. */
    function model(): RouterModel {
        const weights: Record<string, number[]> = {};
        for (const id of routerFeatures('coche le lait')) {
            weights[String(id)] = [Math.log(0.9), Math.log(0.1)];
        }
        return {
            version: 1,
            vocab: ROUTER_VOCAB,
            classes: ['shopping', 'none'],
            prior: [Math.log(0.5), Math.log(0.5)],
            weights,
            unknown: [Math.log(0.01), Math.log(0.01)],
        };
    }

    it('picks the workspace the features point at', () => {
        expect(classifyWithModel(model(), 'coche le lait')?.workspace).toBe(
            'shopping'
        );
    });

    it('refuses an utterance it has no evidence for', () => {
        // No known feature: the two classes tie, so the margin gate refuses.
        expect(classifyWorkspace('zzzz qqqq', model())).toBeUndefined();
    });

    it('refuses when the winner is the "no workspace" class', () => {
        const noneModel = model();
        // Make "none" the confident winner for this very sentence.
        for (const id of routerFeatures('coche le lait')) {
            noneModel.weights[String(id)] = [Math.log(0.05), Math.log(0.95)];
        }
        expect(classifyWorkspace('coche le lait', noneModel)).toBeUndefined();
    });

    it('answers nothing when there is no model', () => {
        expect(classifyWorkspace('coche le lait', null)).toBeUndefined();
    });

    it('explains why it refuses, not just that it refuses', () => {
        // No model at all.
        expect(explainWorkspace('coche le lait', null)).toEqual({
            accepted: false,
            reason: 'no-model',
        });

        const m = model();

        // Nothing to classify.
        expect(explainWorkspace('', m)).toEqual({
            accepted: false,
            reason: 'no-text',
        });

        // A confident "none" is a refusal with a reason, not a workspace.
        const noneModel = model();
        for (const id of routerFeatures('coche le lait')) {
            noneModel.weights[String(id)] = [Math.log(0.05), Math.log(0.95)];
        }
        expect(explainWorkspace('coche le lait', noneModel)).toMatchObject({
            accepted: false,
            reason: 'none-class',
            workspace: 'none',
        });

        // No evidence at all: the classes tie, and the score gate refuses first.
        expect(explainWorkspace('zzzz qqqq', m)).toMatchObject({
            accepted: false,
            reason: 'low-score',
            score: 0.5,
        });

        // A real guess is accepted, with its scores.
        expect(explainWorkspace('coche le lait', m)).toMatchObject({
            accepted: true,
            workspace: 'shopping',
        });
    });
});
