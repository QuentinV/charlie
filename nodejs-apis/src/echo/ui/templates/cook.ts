/**
 * The Echo-Cook page set — `echo-cook/1`.
 *
 * The device renders whatever bundle Charlie publishes for it, so this module
 * is the whole kitchen UI: a home screen, a rack of six timer cards on every
 * main page but the library, one page per cooking step on the 10.1" panel, the
 * list on the 3.5" panel, and a recap once the dish is done.
 *
 * Why the bundle is **generated per publish** instead of being one static
 * document: the contract has no repeater widget (a `list` is just a scroll
 * column) and no way to bind a page switch to a variable, so the pages are
 * baked from the current state — the recipes of the library, the selected
 * recipe's steps and ingredients, and the session's step index. Live values
 * that must change without a republish (the timers, the progress line) are
 * `external.*` variables resolved by Charlie (`echo/ui/vars.ts`).
 *
 * The layout targets both panels by construction: every `main` page is designed
 * for 800x1280 portrait, every `aux` page for 320x480 portrait (the 3.5" module
 * is native 320x480; `CONFIG_ECHO_DISPLAY_SPI_SWAP_XY` would turn it landscape
 * and the aux pages would have to follow).
 */
import { RecipeEstimatedFor, RecipeIngredient } from '../../../types';
import {
    clampStep,
    estimatedForLine,
    ingredientLine,
    primaryDurationMs,
    shortDuration,
    splitSteps,
} from '../../../skills/cook/steps';
import { compileHtml } from '../render';
import { UiBundle, UiTheme } from '../schema';
import { bake, cleanText, escapeHtml, isSafeId } from './text';

/** Stable id of this template (the registry key, and the `data-title` prefix). */
export const COOK_TEMPLATE_ID = 'echo-cook';

/** Recipe cards baked into the `recipes` page (the rest live in the web tab). */
export const COOK_MAX_RECIPES = 12;

/**
 * Step pages baked into the bundle. The contract allows 32 pages and the
 * template owns six fixed ones, so 24 leaves room and keeps a long recipe
 * reachable through the merged tail (`splitSteps`).
 */
export const COOK_MAX_STEPS = 24;

/**
 * Refresh periods of the live variables. The device batches the `external.*`
 * paths that are due into one request (`echo_screen_fetch.cpp`) and never wakes
 * faster than `CONFIG_ECHO_SCREEN_REMOTE_VAR_REFRESH_MS` (1000 ms), so 1 s is the
 * fastest ttl that buys anything: it is also what keeps a countdown from reading
 * more than a second behind the food. The session values move on a step change,
 * which a `call` action pushes through immediately, so they can afford 5 s.
 */
export const COOK_TIMER_TTL_MS = 1000;
export const COOK_SESSION_TTL_MS = 5000;

/**
 * Timer cards the rack binds: three live ones over the last three rings, in two
 * rows of three.
 *
 * Six cards is what the 800x1280 panel can show above the cooking content while
 * every card still reads at a glance. A ring stays in dark red until a newer
 * ring takes its slot, so "which timer just went off?" needs no page of its own.
 *
 * Mirrored in `echo/ui/vars.ts` (which resolves each time and name): the
 * template cannot import it without closing an import cycle (`cook/session.ts`
 * already imports this file), so `vars.test.ts` asserts the two sets of paths
 * match exactly.
 */
const TIMER_LIVE_ROWS = 3;
const TIMER_DONE_ROWS = 3;

/** The dark red of a ring: a finished timer is history, not a warning. */
const TIMER_DONE_COLOR = '#9E2A2A';

/**
 * Vertical air, in the only two units the widget style has.
 *
 * The contract carries `gap` (between a container's children) and `padY`
 * (inside a container's own box) but no `margin`, so a page that wants air
 * between its sections asks its root for a `gap` — a page root is a column —
 * and the band, which wants air above and below itself as one block, asks for
 * `padY` and a `gap` between its two rows.
 */
const COOK_SECTION_GAP = 12;
const COOK_BAND_GAP = 12;
const COOK_BAND_PAD_Y = 12;

/** Warm kitchen palette; `radius` is a number, so it resolves to pixels. */
export const COOK_THEME: UiTheme = {
    bg: '#0F1216',
    surface: '#1A222B',
    text: '#F3F1EA',
    muted: '#9AA7B4',
    accent: '#E8A33D',
    radius: 16,
};

/** Page ids, in one place so the publisher and the tests cannot drift. */
export const COOK_PAGES = {
    home: 'home',
    recipes: 'recipes',
    finished: 'finished',
    ingredients: 'ingredients',
    auxIdle: 'aux-idle',
    auxDone: 'aux-done',
    probe: 'probe',
} as const;

/** `cook-01`, `cook-02`… zero-padded so the ids sort and read the same. */
export function stepPageId(index: number): string {
    return `cook-${String(index + 1).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------- types */

/** One row of the library page. */
export interface CookRecipeCard {
    id: string;
    title: string;
    summary?: string;
}

/** The recipe being cooked, with everything a step/ingredient page bakes. */
export interface CookRecipeDetail extends CookRecipeCard {
    steps: string[];
    ingredients: RecipeIngredient[];
    estimatedFor?: RecipeEstimatedFor;
    prepTimeS?: number;
    cookTimeS?: number;
}

/** One line of the finished recap. `ms` is absent for an instant step. */
export interface CookRecapStep {
    text: string;
    ms?: number;
}

/** What the `finished` page shows once the dish is done. */
export interface CookRecap {
    recipeId: string;
    title: string;
    /** Wall-clock time from opening the recipe to finishing it. */
    totalMs: number;
    steps: CookRecapStep[];
    timers: { label?: string; ms: number }[];
    /** What the cook said along the way ("j'ai ajoute les oignons"). */
    notes: string[];
}

export interface CookTemplateInput {
    /** Library rows, newest first (already mapped by the publisher). */
    recipes?: CookRecipeCard[];
    /** The recipe on screen, when a session is open. */
    active?: CookRecipeDetail | null;
    /** 0-based index of the step on screen. */
    stepIndex?: number;
    /** Recap of the last finished recipe, when there is one. */
    recap?: CookRecap | null;
    rev?: number;
    generatedAt?: string;
    /**
     * Publish the tap probe (see probePage()) as the main panel's default page.
     * The publisher sets it from ECHO_UI_PROBE=1; it is a diagnostic, not a page
     * of the kitchen UI.
     */
    probe?: boolean;
}

/* ----------------------------------------------------------------- helpers */

/** `call:cook.open?{"id":"x"}` — the shorthand the HTML compiler parses. */
function callAction(name: string, params?: Record<string, unknown>): string {
    const json = params ? JSON.stringify(params) : '';
    return json ? `call:${name}?${json}` : `call:${name}`;
}

/** An event attribute from one or more shorthand actions. */
function onTap(...actions: string[]): string {
    return `data-on-tap="${escapeHtml(actions.join(';'))}"`;
}

/**
 * One `<section data-page>`; `targets` is `main`, `aux` or `main,aux`.
 *
 * The root compiles as a column, so `data-gap` on it is the vertical rhythm of
 * the whole page: every section keeps `COOK_SECTION_GAP` of air from its
 * neighbour. No `data-pad*` is declared on purpose — a root that declares no
 * padding gets the device's own edge margin, which declaring one would replace.
 */
function page(id: string, targets: string, title: string, body: string): string {
    const heading = `data-title="${escapeHtml(title)}"`;
    return `<section data-page="${id}" data-targets="${targets}" ${heading} data-gap="${COOK_SECTION_GAP}">${body}</section>`;
}

/** A text widget with the attributes a page needs (size, colour, weight). */
function text(value: string, attrs = ''): string {
    return `<span ${attrs}>${bake(value, 240)}</span>`;
}

/** A button whose label is baked text (never a binding: labels are static here). */
function button(label: string, attrs: string, ...actions: string[]): string {
    return `<button ${attrs} ${onTap(...actions)}>${bake(label, 48)}</button>`;
}

/** A horizontal rule in the theme's surface colour. */
function rule(): string {
    return '<hr data-bg="theme.surface">';
}

/**
 * `<meta name="ui-var">` declarations for the live values.
 *
 * Declaring them explicitly is what sets their ttl: the timers must tick, the
 * session title/progress only changes when a page is published behind it.
 *
 * A card carries two variables (a time over a name) because the contract has no
 * repeater widget, and an unused slot still resolves its time (`00:00:00`) so
 * the rack never reflows between publishes. The paths are mirrored in
 * `echo/ui/vars.ts`, which produces
 * exactly these paths — `vars.test.ts` asserts the two never drift.
 */
function varMeta(): string {
    const declare = (path: string, ttl: number) =>
        `<meta name="ui-var" data-path="${path}" data-kind="remote" data-type="string" data-ttl="${ttl}">`;
    const timerVars = [
        declare('external.timers.summary', COOK_TIMER_TTL_MS),
        declare('external.timers.count', COOK_TIMER_TTL_MS),
    ];
    for (let i = 0; i < TIMER_LIVE_ROWS; i += 1) {
        timerVars.push(declare(`external.timers.time${i + 1}`, COOK_TIMER_TTL_MS));
        timerVars.push(declare(`external.timers.name${i + 1}`, COOK_TIMER_TTL_MS));
    }
    for (let i = 0; i < TIMER_DONE_ROWS; i += 1) {
        timerVars.push(declare(`external.timers.doneTime${i + 1}`, COOK_TIMER_TTL_MS));
        timerVars.push(declare(`external.timers.doneName${i + 1}`, COOK_TIMER_TTL_MS));
    }
    return [
        ...timerVars,
        declare('external.cook.title', COOK_SESSION_TTL_MS),
        declare('external.cook.progress', COOK_SESSION_TTL_MS),
    ].join('');
}

/* ------------------------------------------------------------------- pages */

/** The library. Tapping a card asks Charlie to publish the cooking pages. */
function recipesPage(recipes: CookRecipeCard[]): string {
    const cards = recipes
        .filter((recipe) => isSafeId(recipe.id))
        .map((recipe) => {
            const summary = recipe.summary
                ? text(
                      recipe.summary,
                      'data-size="16" data-color="theme.muted" data-w="100%"'
                  )
                : '';
            return [
                '<div data-w="100%" data-flex="column" data-gap="6" data-pad="18" data-bg="theme.surface"',
                ` data-radius="16" ${onTap(
                    callAction('cook.open', { id: recipe.id }),
                    'reload'
                )}>`,
                text(recipe.title, 'data-size="20" data-w="100%"'),
                summary,
                '</div>',
            ].join('');
        })
        .join('');

    const list = cards
        ? cards
        : text(
              'Aucune recette enregistree. Importe une recette depuis l application, puis rafraichis.',
              'data-size="20" data-color="theme.muted" data-w="100%"'
          );

    return page(
        COOK_PAGES.recipes,
        'main',
        'Recettes',
        [
            '<h2>Recettes</h2>',
            '<span data-size="16" data-color="theme.muted">Les plus recentes</span>',
            `<div data-w="100%" data-type="list" data-grow="1" data-gap="12" data-pad-y="8">${list}</div>`,
            '<div data-w="100%" data-flex="row" data-gap="12">',
            button('Retour', 'data-grow="1" data-size="20" data-pad="18"', 'back'),
            button(
                'Rafraichir',
                'data-grow="1" data-size="20" data-pad="18" data-bg="theme.surface"',
                callAction('cook.refresh'),
                'reload'
            ),
            '</div>',
        ].join('')
    );
}

/**
 * One timer card: the time over the name, both centred.
 *
 * A slot always prints a time (`00:00:00` when unused, from the resolver), so
 * the rack never moves a card when a timer starts or rings. A ring is dark red:
 * its countdown is over, and what the cook has to recognise is which timer it
 * was — the name and what it was set for say that.
 */
function timerCard(kind: 'live' | 'done', index: number): string {
    const slot = index + 1;
    const timePath = `external.timers.${kind === 'done' ? 'doneTime' : 'time'}${slot}`;
    const namePath = `external.timers.${kind === 'done' ? 'doneName' : 'name'}${slot}`;
    const timeColor = kind === 'done' ? ` data-color="${TIMER_DONE_COLOR}"` : '';
    const nameColor = kind === 'done' ? TIMER_DONE_COLOR : 'theme.muted';
    return [
        '<div data-grow="1" data-flex="column" data-gap="4" data-pad="12"',
        ' data-bg="theme.surface" data-radius="16">',
        `<span data-size="28" data-w="100%" data-align="center"${timeColor}>{{${timePath}}}</span>`,
        `<span data-size="16" data-w="100%" data-align="center" data-color="${nameColor}">{{${namePath}}}</span>`,
        '</div>',
    ].join('');
}

/**
 * The rack of six timer cards that rides on the kitchen pages.
 *
 * Live timers first, then what already rang, three per row. It opens `home`,
 * every step page and `finished`, so the eye always finds it in the same place;
 * it is not on `recipes`, which is the library, not the kitchen. Control is by
 * voice — there is no button here, and no page of its own.
 */
function timerBand(): string {
    const row = (kind: 'live' | 'done', count: number): string =>
        `<div data-w="100%" data-flex="row" data-gap="${COOK_BAND_GAP}">${Array.from(
            { length: count },
            (_unused, index) => timerCard(kind, index)
        ).join('')}</div>`;
    return [
        `<div data-w="100%" data-flex="column" data-gap="${COOK_BAND_GAP}" data-pad-y="${COOK_BAND_PAD_Y}">`,
        row('live', TIMER_LIVE_ROWS),
        row('done', TIMER_DONE_ROWS),
        '</div>',
    ].join('');
}

/**
 * The tap probe: five wide targets across the panel, each with its own id.
 *
 * A touch that lands where no widget is produces no log line at all, so from the
 * outside "the button does not react" and "the touch never reached the tree" look
 * identical — which is how a mis-mapped touch controller stayed invisible for
 * weeks (see the calibration in `echo_display_touch.cpp`). These targets are a
 * full 800x230, so a miss is a physical impossibility, and each carries an id:
 * the device logs `tap on widget "probe-br"`, which says exactly which part of
 * the panel was reachable. Published only when ECHO_UI_PROBE=1, as the main
 * panel's default page, so reaching it needs no tap either.
 *
 * 230 and not 250: the 10.1" panel is 1280 px tall and the sticky header
 * (`CONFIG_ECHO_SCREEN_HEADER_HEIGHT`, 56 px) is reserved on every page, so five
 * rows of 250 px no longer fit underneath it.
 */
function probePage(): string {
    const target = (id: string, label: string): string =>
        button(
            label,
            `id="${id}" data-w="100%" data-h="230" data-size="24" data-pad="18" data-bg="theme.surface"`,
            'reload'
        );
    return page(
        COOK_PAGES.probe,
        'main',
        'Probe',
        [
            target('probe-tl', 'HAUT GAUCHE'),
            target('probe-tr', 'HAUT DROITE'),
            target('probe-mid', 'MILIEU'),
            target('probe-bl', 'BAS GAUCHE'),
            target('probe-br', 'BAS DROITE'),
        ].join('')
    );
}

/**
 * Home: the timer cards, what is cooking, and the way in.
 *
 * No clock and no "Echo-Cook" title: the 10.1" panel has a sticky header on its
 * top layer (`echo_screen_header.cpp`) with the clock, Charlie's state and the
 * last answer, and it sits above every page. A second clock here would drift
 * apart from the band the first time one of them missed a tick, and the title is
 * what the band's right-hand corner already says.
 */
function homePage(hasRecap: boolean): string {
    const resume = hasRecap
        ? button(
              'Derniere recette',
              'data-w="100%" data-size="16" data-pad="16" data-bg="theme.surface"',
              `navigate:${COOK_PAGES.finished}`
          )
        : '';
    return page(
        COOK_PAGES.home,
        'main',
        'Cuisine',
        [
            timerBand(),
            '<span data-size="20" data-color="theme.muted">Recette en cours</span>',
            '<h2 data-w="100%">{{external.cook.title}}</h2>',
            '<span data-size="16" data-color="theme.muted">{{external.cook.progress}}</span>',
            rule(),
            button(
                'Choisir une recette',
                'data-w="100%" data-size="28" data-pad="24"',
                `navigate:${COOK_PAGES.recipes}`
            ),
            resume,
        ].join('')
    );
}

/**
 * Aux panel outside cooking: the kitchen clock.
 *
 * The 3.5" panel is what the room reads from across the kitchen, so the time is
 * the biggest element the fonts allow (`h1` = 56 px, 161 px wide) with the date
 * under it, and the cooking state stacked at the bottom. Both values are
 * device-local (`core.time.*`, echo_screen_vars.cpp): the firmware re-reads them
 * on every UI tick, so nothing is published to make a minute pass.
 *
 * Widths are explicit all the way down on purpose. The panel is 320x480
 * portrait, and a `100%` width resolved inside a wrapper that is itself only
 * content-sized collapses -- the clock then wraps although its text is half the
 * panel wide.
 */
function auxIdlePage(): string {
    return page(
        COOK_PAGES.auxIdle,
        'aux',
        'Echo-Cook',
        [
            '<div data-w="100%" data-grow="1" data-valign="middle" data-gap="4" data-pad="12">',
            '<h1 data-w="100%" data-align="center">{{core.time.hhmm}}</h1>',
            '<span data-size="16" data-color="theme.muted" data-w="100%" data-align="center">{{core.time.date}}</span>',
            '</div>',
            rule(),
            // 320 px cannot hold two 16 px strings side by side: one per line.
            '<div data-w="100%" data-flex="column" data-gap="2">',
            '<span data-size="16" data-color="theme.muted" data-w="100%">{{external.cook.title}}</span>',
            '<span data-size="16" data-color="theme.muted" data-w="100%">{{external.timers.summary}}</span>',
            '</div>',
        ].join('')
    );
}

/** Aux panel while cooking: the ingredients, always visible next to the steps. */
function ingredientsPage(recipe: CookRecipeDetail): string {
    const lines = (recipe.ingredients ?? [])
        .map((ingredient) => ingredientLine(ingredient))
        .filter(Boolean)
        // 16 px lines on a 320 px panel: each owns the full width and wraps.
        .map((line) => text(line, 'data-size="16" data-w="100%"'))
        .join('');
    const estimate = estimatedForLine(recipe.estimatedFor);
    const header = estimate
        ? `<span data-size="16" data-color="theme.muted" data-w="100%">${bake(estimate, 40)}</span>`
        : '';

    return page(
        COOK_PAGES.ingredients,
        'aux',
        'Ingredients',
        [
            '<div data-w="100%" data-flex="row" data-gap="8" data-valign="middle">',
            '<h3>Ingredients</h3>',
            '<span data-grow="1" data-align="right" data-size="16" data-color="theme.muted">{{external.cook.progress}}</span>',
            '</div>',
            header,
            rule(),
            `<div data-w="100%" data-type="list" data-grow="1" data-gap="6">${lines}</div>`,
        ].join('')
    );
}

/** Aux panel once the dish is done: the headline of the recap. */
function auxDonePage(recap: CookRecap): string {
    return page(
        COOK_PAGES.auxDone,
        'aux',
        'Bon appetit',
        [
            '<div data-w="100%" data-grow="1" data-valign="middle" data-gap="8" data-pad="16">',
            '<h3>Bon appetit !</h3>',
            `<span data-size="20" data-w="100%">${bake(recap.title, 60)}</span>`,
            `<span data-size="16" data-color="theme.muted" data-w="100%">Termine en ${bake(
                shortDuration(recap.totalMs),
                20
            )}</span>`,
            '<h4>{{core.time.hhmm}}</h4>',
            '</div>',
        ].join('')
    );
}

/**
 * One cooking step, full screen on the 10.1" panel.
 *
 * Navigation is local (`navigate` + `cook.sync`), so a tap costs no round trip;
 * the `sync` call only keeps Charlie's session on the same step so a voice
 * question ("et ensuite ?") and the next republish agree with the screen.
 */
function stepPage(recipe: CookRecipeDetail, steps: string[], index: number): string {
    const total = steps.length;
    const step = steps[index] ?? '';
    const next = steps[index + 1];
    const isLast = index === total - 1;
    const duration = primaryDurationMs(step);

    const timerButton = duration
        ? button(
              `Minuteur ${shortDuration(duration)}`,
              'data-w="100%" data-size="20" data-pad="18" data-bg="theme.accent" data-color="theme.bg"',
              callAction('cook.timer', {
                  ms: duration,
                  label: cleanText(step, 32),
              })
          )
        : '';

    const previous =
        index > 0
            ? button(
                  'Precedent',
                  'data-grow="1" data-size="20" data-pad="18" data-bg="theme.surface"',
                  `navigate:${stepPageId(index - 1)}`,
                  callAction('cook.sync', { index: index - 1 })
              )
            : button(
                  'Precedent',
                  'data-grow="1" data-size="20" data-pad="18" data-bg="theme.surface" data-disabled="true"'
              );

    const forward = isLast
        ? button(
              'Terminer',
              'data-grow="1" data-size="20" data-pad="18" data-bg="theme.accent" data-color="theme.bg"',
              callAction('cook.finish'),
              'reload'
          )
        : button(
              'Suivant',
              'data-grow="1" data-size="20" data-pad="18" data-bg="theme.accent" data-color="theme.bg"',
              `navigate:${stepPageId(index + 1)}`,
              callAction('cook.sync', { index: index + 1 })
          );

    const nextLine = next
        ? `<span data-size="16" data-color="theme.muted" data-w="100%">Ensuite : ${bake(
              next,
              120
          )}</span>`
        : '<span data-size="16" data-color="theme.muted">Derniere etape</span>';

    return page(
        stepPageId(index),
        'main',
        `Etape ${index + 1}`,
        [
            timerBand(),
            '<div data-w="100%" data-flex="row" data-gap="12" data-valign="middle">',
            `<span data-size="20" data-color="theme.accent">Etape ${index + 1}/${total}</span>`,
            `<span data-grow="1" data-align="right" data-size="16" data-color="theme.muted">${bake(
                recipe.title,
                40
            )}</span>`,
            '</div>',
            rule(),
            '<div data-w="100%" data-grow="1" data-valign="middle" data-gap="12">',
            `<h2 data-w="100%">${bake(step, 220)}</h2>`,
            nextLine,
            '</div>',
            timerButton,
            '<div data-w="100%" data-flex="row" data-gap="12">',
            previous,
            forward,
            '</div>',
            button(
                'Quitter',
                'data-w="100%" data-size="16" data-pad="16" data-bg="theme.surface"',
                callAction('cook.close'),
                'reload'
            ),
        ].join('')
    );
}

/** What the dish took and what happened: the recap page after the last step. */
function finishedPage(recap: CookRecap): string {
    const rows = recap.steps
        .slice(0, COOK_MAX_STEPS)
        .map((step, index) => {
            // A step under a minute is not worth a duration: "0 min" reads like
            // a bug on a kitchen screen.
            const time = step.ms && step.ms >= 60000 ? ` - ${shortDuration(step.ms)}` : '';
            return text(
                `${index + 1}. ${step.text}${time}`,
                'data-size="16" data-w="100%"'
            );
        })
        .join('');

    const timers = recap.timers.length
        ? `<span data-size="16" data-color="theme.muted" data-w="100%">Minuteurs : ${bake(
              recap.timers
                  .slice(0, 6)
                  .map(
                      (timer) =>
                          `${timer.label || 'minuteur'} ${shortDuration(timer.ms)}`
                  )
                  .join(' - '),
              200
          )}</span>`
        : '';

    const notes = recap.notes.length
        ? `<span data-size="16" data-color="theme.muted" data-w="100%">Notes : ${bake(
              recap.notes.slice(-3).join(' - '),
              200
          )}</span>`
        : '';

    const again = isSafeId(recap.recipeId)
        ? button(
              'Refaire',
              'data-grow="1" data-size="16" data-pad="16" data-bg="theme.surface"',
              callAction('cook.open', { id: recap.recipeId }),
              'reload'
          )
        : '';

    const shopping = isSafeId(recap.recipeId)
        ? button(
              'Aux courses',
              'data-grow="1" data-size="16" data-pad="16" data-bg="theme.surface"',
              callAction('cook.addToShopping', { id: recap.recipeId })
          )
        : '';

    return page(
        COOK_PAGES.finished,
        'main',
        'Recap',
        [
            timerBand(),
            '<h1>Bon appetit !</h1>',
            `<span data-size="20" data-w="100%">${bake(recap.title, 60)}</span>`,
            `<span data-size="16" data-color="theme.muted">Termine en ${bake(
                shortDuration(recap.totalMs),
                20
            )} - ${recap.steps.length} etapes</span>`,
            rule(),
            `<div data-w="100%" data-type="list" data-grow="1" data-gap="6">${rows}</div>`,
            timers,
            notes,
            '<div data-w="100%" data-flex="row" data-gap="12">',
            shopping,
            again,
            '</div>',
            button(
                'Accueil',
                'data-w="100%" data-size="20" data-pad="18" data-bg="theme.accent" data-color="theme.bg"',
                callAction('cook.close'),
                `navigate:${COOK_PAGES.home}`,
                'reload'
            ),
        ].join('')
    );
}

/* ------------------------------------------------------------------ bundle */

/**
 * Compile the whole Echo-Cook UI for one publish.
 *
 * The result is sealed and validated by the HTML compiler, so a caller can hand
 * it straight to `publishUiBundle()`; a bundle that does not fit the contract
 * throws `UiCompileError` with the issues instead of reaching the panel.
 */
export function renderCookBundle(input: CookTemplateInput = {}): UiBundle {
    const recipes = (input.recipes ?? []).slice(0, COOK_MAX_RECIPES);
    const active = input.active ?? null;
    const steps = active ? splitSteps(active.steps ?? [], COOK_MAX_STEPS) : [];
    const stepIndex = active ? clampStep(input.stepIndex ?? 0, steps.length) : 0;

    const recap =
        input.recap && isSafeId(input.recap.recipeId) ? input.recap : null;
    const cooking = !!active && steps.length > 0;
    const hasIngredients = !!active && (active.ingredients ?? []).length > 0;

    const sections: string[] = [
        homePage(!!recap),
        recipesPage(recipes),
        auxIdlePage(),
    ];
    if (cooking) {
        sections.push(...steps.map((_step, index) => stepPage(active!, steps, index)));
        if (hasIngredients) {
            sections.push(ingredientsPage(active!));
        }
    }
    if (recap) {
        sections.push(finishedPage(recap), auxDonePage(recap));
    }
    if (input.probe) {
        /* Diagnostic: the probe becomes the main panel's default page, so a
         * touch can be tested without navigating to it first (see probePage()). */
        sections.push(probePage());
    }

    const defaults: { main: string; aux: string } = recap
        ? { main: COOK_PAGES.finished, aux: COOK_PAGES.auxDone }
        : cooking
          ? {
                main: stepPageId(stepIndex),
                aux: hasIngredients ? COOK_PAGES.ingredients : COOK_PAGES.auxIdle,
            }
          : { main: COOK_PAGES.home, aux: COOK_PAGES.auxIdle };
    if (input.probe) {
        defaults.main = COOK_PAGES.probe;
    }

    return compileHtml(`${varMeta()}${sections.join('')}`, {
        rev: input.rev ?? 1,
        theme: COOK_THEME,
        defaults,
        externalTtl: COOK_SESSION_TTL_MS,
        generatedAt: input.generatedAt,
    });
}