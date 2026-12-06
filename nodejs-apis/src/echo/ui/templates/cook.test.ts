import { validateBundle } from '../schema';
import {
    COOK_PAGES,
    COOK_SESSION_TTL_MS,
    COOK_TIMER_TTL_MS,
    CookRecipeDetail,
    CookRecap,
    renderCookBundle,
    stepPageId,
} from './cook';

const RECIPE: CookRecipeDetail = {
    id: 'a1b2c3',
    title: 'Gratin dauphinois',
    summary: 'Recette « Gratin dauphinois » pour 4 personnes.',
    steps: [
        'Eplucher les pommes de terre et les couper en rondelles.',
        'Faire chauffer la creme avec l ail pendant 5 minutes.',
        'Disposer les pommes de terre, saler et poivrer.',
        'Enfourner 45 minutes a 180 degres.',
    ],
    ingredients: [
        { name: 'Pommes de terre', quantity: 1, unit: 'kg' },
        { name: 'Creme fraiche', quantity: 50, unit: 'cl', note: 'entiere' },
        { name: 'Ail', quantity: 2, unit: 'gousse' },
    ],
    estimatedFor: { persons: 4, quantity: 0 },
};

const RECAP: CookRecap = {
    recipeId: RECIPE.id,
    title: RECIPE.title,
    totalMs: 42 * 60 * 1000,
    steps: [
        { text: RECIPE.steps[0], ms: 4 * 60 * 1000 },
        { text: RECIPE.steps[1], ms: 0 },
        { text: RECIPE.steps[3], ms: 45 * 60 * 1000 },
    ],
    timers: [{ label: 'Enfourner', ms: 45 * 60 * 1000 }],
    notes: ["j'ai ajoute les pommes de terre"],
};

const pageIds = (bundle: ReturnType<typeof renderCookBundle>) =>
    bundle.pages.map((page) => page.id);

const pageOf = (bundle: ReturnType<typeof renderCookBundle>, id: string) => {
    const page = bundle.pages.find((candidate) => candidate.id === id);
    if (!page) throw new Error(`no page ${id}`);
    return page;
};

describe('echo-cook template', () => {
    it('opens on the home page with the aux panel alive', () => {
        const bundle = renderCookBundle({ recipes: [RECIPE] });
        expect(bundle.defaults).toEqual({
            main: COOK_PAGES.home,
            aux: COOK_PAGES.auxIdle,
        });
        expect(pageIds(bundle)).toEqual(
            expect.arrayContaining([
                COOK_PAGES.home,
                COOK_PAGES.recipes,
                COOK_PAGES.auxIdle,
            ])
        );
        // No page of its own for the timers: the rack of cards rides on the
        // kitchen pages (see the rack tests below).
        expect(pageIds(bundle)).not.toContain('timers');
        expect(pageIds(bundle).some((id) => id.startsWith('cook-'))).toBe(false);
        expect(validateBundle(bundle).ok).toBe(true);
    });

    it('leaves the clock and the title to the sticky header', () => {
        // The 10.1" header (echo_screen_header.cpp) draws the clock, Charlie's
        // state and the last answer on the display's top layer, above every page.
        // A second clock on the page would drift apart from the band the moment
        // one of them missed a tick, so the page owns neither it nor the title.
        const bundle = renderCookBundle({ recipes: [RECIPE] });
        const home = JSON.stringify(pageOf(bundle, COOK_PAGES.home));
        expect(home).not.toContain('core.time.hhmm');
        expect(home).not.toContain('Echo-Cook');
        // What the page is for is still there: what is cooking, the timers, a
        // separator, and the two ways in.
        expect(home).toContain('Recette en cours');
        expect(home).toContain('{{external.cook.title}}');
        expect(home).toContain('{{external.timers.time1}}');
        expect(home).toContain('{{external.timers.name1}}');
        expect(home).toContain('"type":"divider"');
        expect(home).not.toContain('Minuteurs');
        expect(validateBundle(bundle).ok).toBe(true);
    });

    it('puts a big clock and the date on the idle aux panel', () => {
        const bundle = renderCookBundle({ recipes: [RECIPE] });
        const aux = pageOf(bundle, COOK_PAGES.auxIdle);
        const json = JSON.stringify(aux);

        expect(aux.targets).toEqual(['aux']);
        // `h1` is the 56 px face: the clock is what the panel is for when idle.
        expect(/"size":56/.test(json)).toBe(true);
        expect(json).toContain('{{core.time.hhmm}}');
        expect(json).toContain('{{core.time.date}}');
        // Both are device-local: the firmware re-reads them on every UI tick, so
        // a minute passes without a publish.
        expect(bundle.vars['core.time.hhmm']).toMatchObject({ kind: 'local' });
        expect(bundle.vars['core.time.date']).toMatchObject({ kind: 'local' });
        // 320 px wide, and a percentage width only resolves against a parent with
        // a definite size: every text owns the full width, and the recipe/timers
        // pair is stacked instead of sharing a row (which is what wrapped the
        // 161 px clock onto two lines).
        const texts = (json.match(/"type":"text"/g) ?? []).length;
        const widths = (json.match(/"w":"100%"/g) ?? []).length;
        expect(texts).toBeGreaterThanOrEqual(3);
        expect(widths).toBeGreaterThanOrEqual(texts);
        expect(json).not.toContain('"type":"row"');
        expect(json).toContain('"size":16');
        expect(json).not.toContain('"size":20');
        expect(validateBundle(bundle).ok).toBe(true);
    });

    it('bakes the library with one call+reload per recipe', () => {
        const bundle = renderCookBundle({ recipes: [RECIPE] });
        const recipes = JSON.stringify(pageOf(bundle, COOK_PAGES.recipes));
        expect(recipes).toContain('Gratin dauphinois');
        expect(recipes).toContain('"action":"cook.open"');
        expect(recipes).toContain('"id":"a1b2c3"');
        expect(recipes).toContain('"do":"reload"');
    });

    it('drops a recipe whose id cannot travel in an action', () => {
        const bundle = renderCookBundle({
            recipes: [{ id: 'bad id"', title: 'Injected', summary: '' }],
        });
        const recipes = JSON.stringify(pageOf(bundle, COOK_PAGES.recipes));
        expect(recipes).not.toContain('Injected');
        expect(recipes).toContain('Aucune recette');
    });

    it('gives every step a page and the aux panel the ingredients', () => {
        const bundle = renderCookBundle({ recipes: [RECIPE], active: RECIPE });
        expect(bundle.defaults).toEqual({
            main: stepPageId(0),
            aux: COOK_PAGES.ingredients,
        });
        RECIPE.steps.forEach((_step, index) =>
            expect(pageIds(bundle)).toContain(stepPageId(index))
        );
        const ingredients = JSON.stringify(pageOf(bundle, COOK_PAGES.ingredients));
        expect(ingredients).toContain('1 kg - Pommes de terre');
        expect(ingredients).toContain('50 cl - Creme fraiche (entiere)');
    });

    it('follows the session step and keeps taps local', () => {
        const bundle = renderCookBundle({
            recipes: [RECIPE],
            active: RECIPE,
            stepIndex: 1,
        });
        expect(bundle.defaults?.main).toBe(stepPageId(1));
        const step = pageOf(bundle, stepPageId(1));
        expect(step.targets).toEqual(['main']);
        const json = JSON.stringify(step);
        expect(json).toContain('"page":"cook-01"');
        expect(json).toContain('"page":"cook-03"');
        expect(json).toContain('"action":"cook.sync"');
    });

    it('turns a duration written in a step into a timer button', () => {
        const bundle = renderCookBundle({ recipes: [RECIPE], active: RECIPE });
        // Step 2 says "pendant 5 minutes".
        const second = JSON.stringify(pageOf(bundle, stepPageId(1)));
        expect(second).toContain('"action":"cook.timer"');
        expect(second).toContain('"ms":300000');
        // Step 4 says "45 minutes".
        expect(JSON.stringify(pageOf(bundle, stepPageId(3)))).toContain('"ms":2700000');
        // Step 1 has no duration: no timer button.
        expect(JSON.stringify(pageOf(bundle, stepPageId(0)))).not.toContain(
            '"action":"cook.timer"'
        );
    });

    it('ends the last step on a finish action', () => {
        const bundle = renderCookBundle({ recipes: [RECIPE], active: RECIPE });
        const last = JSON.stringify(
            pageOf(bundle, stepPageId(RECIPE.steps.length - 1))
        );
        expect(last).toContain('"action":"cook.finish"');
        expect(last).not.toContain('"page":"cook-05"');
    });

    it('renders the recap on both panels once the dish is done', () => {
        const bundle = renderCookBundle({ recipes: [RECIPE], recap: RECAP });
        expect(bundle.defaults).toEqual({
            main: COOK_PAGES.finished,
            aux: COOK_PAGES.auxDone,
        });
        const finished = JSON.stringify(pageOf(bundle, COOK_PAGES.finished));
        expect(finished).toContain('Termine en 42 min');
        expect(finished).toContain('4 min');
        expect(finished).toContain('45 min');
        expect(finished).toContain('"action":"cook.addToShopping"');
        expect(finished).toContain("j'ai ajoute les pommes de terre");
        expect(validateBundle(bundle).ok).toBe(true);
    });

    it('caps a long recipe at the page budget instead of failing', () => {
        const long: CookRecipeDetail = {
            ...RECIPE,
            steps: Array.from({ length: 30 }, (_v, i) => `Etape ${i + 1} sans duree.`),
        };
        const bundle = renderCookBundle({ recipes: [RECIPE], active: long });
        const steps = pageIds(bundle).filter((id) => id.startsWith('cook-'));
        expect(steps).toHaveLength(24);
        expect(steps[steps.length - 1]).toBe(stepPageId(23));
        expect(JSON.stringify(bundle.pages)).toContain('Suite (etapes 24 a 30)');
        expect(bundle.pages.length).toBeLessThanOrEqual(32);
        expect(validateBundle(bundle).ok).toBe(true);
    });

    it('keeps baked text printable and literal', () => {
        const exotic: CookRecipeDetail = {
            ...RECIPE,
            title: 'Tarte à l’œuf 🍲',
            summary: '',
            steps: ['Garde {{core.time.hhmm}} hors du four.', 'Prix: 12 €'],
            ingredients: [{ name: 'Œufs frais', quantity: 6 }],
        };
        const bundle = renderCookBundle({ recipes: [exotic], active: exotic });
        const json = JSON.stringify(bundle);

        // No glyph outside Latin-1 anywhere in the document.
        expect(/[^\x00-\xff]/.test(json)).toBe(false);
        expect(json).toContain('Tarte à l');
        expect(json).toContain('Oeufs');
        expect(json).toContain('{ {core.time.hhmm} }');
        // The literal braces have not declared a variable of their own.
        expect(bundle.vars['core.time.hhmm']).toBeDefined();
        expect(
            Object.keys(bundle.vars).filter((path) => path.includes('{'))
        ).toHaveLength(0);
    });

    it('declares the live variables with their refresh periods', () => {
        const bundle = renderCookBundle({ recipes: [RECIPE] });
        // 1 s is the fastest ttl that buys anything: the device never wakes its
        // fetch task faster than CONFIG_ECHO_SCREEN_REMOTE_VAR_REFRESH_MS
        // (1000 ms), and at 1 s a countdown reads at most a second behind.
        expect(COOK_TIMER_TTL_MS).toBe(1000);
        expect(bundle.vars['external.timers.summary']).toMatchObject({
            kind: 'remote',
            ttl: COOK_TIMER_TTL_MS,
        });
        // Two variables per card: the contract has no repeater, so the rack
        // binds three live cards (a time and a name each) and three rings.
        for (const path of [
            'external.timers.time1',
            'external.timers.name2',
            'external.timers.time3',
            'external.timers.doneTime1',
            'external.timers.doneName3',
        ]) {
            expect(bundle.vars[path]).toMatchObject({
                kind: 'remote',
                ttl: COOK_TIMER_TTL_MS,
            });
        }
        expect(bundle.vars['external.timers.doneTime4']).toBeUndefined();
        expect(bundle.vars['external.cook.title']).toMatchObject({
            kind: 'remote',
            ttl: COOK_SESSION_TTL_MS,
        });
    });

    it('opens the home page with a rack of six timer cards', () => {
        const bundle = renderCookBundle({ recipes: [RECIPE] });
        const home = pageOf(bundle, COOK_PAGES.home);
        const json = JSON.stringify(home);

        // Twelve bindings: each card is a time over a name.
        for (const row of ['time1', 'time2', 'time3', 'name1', 'name2', 'name3']) {
            expect(json).toContain(`{{external.timers.${row}}}`);
        }
        for (const row of [
            'doneTime1',
            'doneTime2',
            'doneTime3',
            'doneName1',
            'doneName2',
            'doneName3',
        ]) {
            expect(json).toContain(`{{external.timers.${row}}}`);
        }
        expect(json).not.toContain('{{external.timers.lines}}');

        // The band is one column of two rows of three surface cards, and it is
        // the first thing on the page so the eye finds it in the same place on
        // every page. The air between the two rows is the band's own `gap`; the
        // air above and below the band is its `padY` -- the widget style has no
        // margin, so a section spaces itself with padding or with a gap.
        expect((home.root.style ?? {}).gap).toBe(12);
        const band = home.root.children[0] as any;
        expect(band.children).toHaveLength(2);
        const live = band.children[0] as any;
        const rings = band.children[1] as any;
        expect(band.type).toBe('col');
        expect(band.style.flex).toBe('column');
        expect(band.style.w).toBe('100%');
        expect(band.style.gap).toBe(12);
        expect(band.style.padY).toBe(12);
        for (const row of [live, rings]) {
            expect(row.style.flex).toBe('row');
            expect(row.style.w).toBe('100%');
            expect(row.style.gap).toBe(12);
            expect(row.children).toHaveLength(3);
            for (const card of row.children) {
                // The card is a column sized by its row (grow), not by a width.
                expect(card.type).toBe('col');
                expect(card.style.flex).toBe('column');
                expect(card.style.grow).toBe(1);
                expect(card.style.bg).toBe('theme.surface');
                expect(card.style.radius).toBe(16);
                expect(card.style.pad).toBe(12);
                expect(card.style.gap).toBe(4);
                expect(card.children).toHaveLength(2);
                expect(card.children[0].type).toBe('text');
                expect(card.children[1].type).toBe('text');
                expect(card.children[0].style.size).toBe(28);
                expect(card.children[1].style.size).toBe(16);
                expect(card.children[0].style.align).toBe('center');
                expect(card.children[1].style.align).toBe('center');
                expect(card.children[0].style.w).toBe('100%');
                expect(card.children[1].style.w).toBe('100%');
            }
        }
        // A ring is history: dark red on both lines.
        for (const card of rings.children) {
            expect(card.children[0].style.color).toBe('#9E2A2A');
            expect(card.children[1].style.color).toBe('#9E2A2A');
        }
        // The live cards are normal text with muted names.
        expect((live.children[0] as any).children[0].style.color).toBeUndefined();
        expect((live.children[0] as any).children[1].style.color).toBe('theme.muted');
        expect(validateBundle(bundle).ok).toBe(true);
    });

    it('gives every page the same vertical rhythm between its sections', () => {
        // A page root compiles as a column, so `data-gap` on the section is what
        // holds its sections apart. Every page carries it, the aux panel too.
        const bundle = renderCookBundle({
            recipes: [RECIPE],
            active: RECIPE,
            stepIndex: 1,
            recap: RECAP,
            probe: true,
        });
        for (const page of bundle.pages) {
            expect((page.root.style ?? {}).gap).toBe(12);
        }
    });

    it('keeps the rack on home, steps and the recap, and off the library', () => {
        const bundle = renderCookBundle({
            recipes: [RECIPE],
            active: RECIPE,
            recap: RECAP,
        });

        for (const id of [
            COOK_PAGES.home,
            stepPageId(0),
            stepPageId(3),
            COOK_PAGES.finished,
        ]) {
            expect(JSON.stringify(pageOf(bundle, id))).toContain(
                '{{external.timers.time1}}'
            );
        }
        for (const id of [
            COOK_PAGES.recipes,
            COOK_PAGES.ingredients,
            COOK_PAGES.auxIdle,
            COOK_PAGES.auxDone,
        ]) {
            expect(JSON.stringify(pageOf(bundle, id))).not.toContain(
                '{{external.timers.time1}}'
            );
        }
        // The 3.5" panel keeps the one-line summary: 320 px has no room for a
        // rack, and the room only needs "what is counting down".
        expect(JSON.stringify(pageOf(bundle, COOK_PAGES.auxIdle))).toContain(
            '{{external.timers.summary}}'
        );
        expect(validateBundle(bundle).ok).toBe(true);
    });

    it('leaves the timers to voice: no timer button, no cancellation', () => {
        const bundle = renderCookBundle({
            recipes: [RECIPE],
            active: RECIPE,
            recap: RECAP,
        });
        const json = JSON.stringify(bundle.pages);

        expect(json).not.toContain('cook.cancelTimer');
        expect(json).not.toContain('Tout annuler');
        expect(json).not.toContain('+ 5 min');
        // A step that names a duration still starts a timer on a tap.
        expect(json).toContain('"action":"cook.timer"');
    });

    it('gives every container an explicit width', () => {
        // A container with no width keeps LVGL's class default (130x130) and a
        // `100%` child of a content-sized parent collapses, so every wrapper on
        // the path to a percentage child has to own the panel width itself.
        const bundle = renderCookBundle({
            recipes: [RECIPE],
            active: RECIPE,
            stepIndex: 1,
            recap: RECAP,
        });

        const missing: string[] = [];
        const walk = (node: any, depth: number) => {
            if (depth > 0 && ['row', 'col', 'scroll', 'list'].includes(node.type)) {
                // A timer card is sized by its row's flex-grow: there is no
                // percentage it could honestly own.
                if (node.style?.grow !== 1 && node.style?.w !== '100%') {
                    missing.push(`${node.type} without data-w`);
                }
            }
            // A button that is not inside a row of its own is a full-width
            // action: it used to be content-sized (~100 px at the far left),
            // which on a 10" panel is a target a finger misses.
            if (depth === 1 && node.type === 'button' && node.style?.w !== '100%') {
                missing.push(`lone button "${node.label}" without data-w`);
            }
            for (const child of node.children ?? []) {
                walk(child, depth + 1);
            }
        };
        for (const page of bundle.pages) {
            walk(page.root, 0);
        }

        expect(missing).toEqual([]);
    });

    it('publishes the tap probe only when asked, as the main default page', () => {
        // ECHO_UI_PROBE=1 (publish.ts) turns on a diagnostic page of five wide
        // targets with ids: with a touch that lands somewhere else entirely, the
        // 'tap on widget "probe-br"' log line is what says which part of the
        // panel was reachable.
        const plain = renderCookBundle({ recipes: [RECIPE] });
        expect(plain.pages.some((page) => page.id === COOK_PAGES.probe)).toBe(false);
        expect(plain.defaults.main).toBe(COOK_PAGES.home);

        const probe = renderCookBundle({ recipes: [RECIPE], probe: true });
        const page = probe.pages.find((candidate) => candidate.id === COOK_PAGES.probe);
        expect(page).toBeDefined();
        expect(probe.defaults.main).toBe(COOK_PAGES.probe);

        const targets = (page as any).root.children.filter(
            (child: any) => child.type === 'button'
        );
        expect(targets.map((child: any) => child.id)).toEqual([
            'probe-tl',
            'probe-tr',
            'probe-mid',
            'probe-bl',
            'probe-br',
        ]);
        for (const target of targets) {
            // A miss has to be a physical impossibility: full width, 230 px tall
            // (five of them have to fit under the sticky header's 56 px band).
            expect(target.style.w).toBe('100%');
            expect(target.style.h).toBe(230);
            expect(target.on.tap.length).toBeGreaterThan(0);
        }
    });
});