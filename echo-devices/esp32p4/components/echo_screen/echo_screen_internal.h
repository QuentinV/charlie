/*
 * Internal model and cross-file API of the Echo-Cook kitchen screen.
 *
 * The UI is built in C++ now: no JSON bundle is pulled from Charlie. The panel
 * keeps a small in-RAM model (timers, recipe library, the shopping list, the
 * active cooking session) that four provider paths feed —
 *
 *   timers   the WebSocket push (ECHO_EVT_TIMERS), parsed by echo_ha
 *   recipes  the REST API (GET /api/recipes)
 *   shopping the REST API (GET /api/shopping, read-only)
 *   active   the cooking session (GET /api/cook/<id>; a recipe is opened with
 *            /open, a step posted to /step, a timer started with /timer and the
 *            dish finished with /finish or forgotten with DELETE /<id>)
 *
 * Every write raises a revision counter; the UI task (the echo_ui service hook)
 * notices the change and rewrites only the labels that moved. Writes never touch
 * LVGL: they come from the event-loop task (WebSocket, gestures) or the REST
 * task and only touch the model under a mutex.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "esp_err.h"
#include "lvgl.h"

#include "echo_events.h"
#include "echo_screen.h"

/* ------------------------------------------------------------------- limits */

#define ES_TIMER_MAX   6  /*!< Timer cards the rack can show.               */
#define ES_RECIPE_MAX  12 /*!< Recipe rows the library page holds.          */
#define ES_STEP_MAX    24 /*!< Steps of the active recipe kept in RAM.      */
#define ES_ING_MAX     24 /*!< Ingredient lines kept for the 3.5" panel.    */
#define ES_SHOP_MAX    32 /*!< Shopping rows the list page holds.           */

#define ES_LABEL_MAX    32
#define ES_ID_MAX       41
#define ES_TITLE_MAX    64
#define ES_SUMMARY_MAX  96
#define ES_STEP_TEXT_MAX 200
#define ES_ING_TEXT_MAX  96
#define ES_SHOP_NAME_MAX 48
#define ES_SHOP_QTY_MAX  24

#define ES_STEP_TIMER_MAX 12 /*!< The step button's text: "1 h 30", "45 min".   */
#define ES_RECAP_TIMER_MAX 4 /*!< Timers a finished dish's digest lists.          */
#define ES_RECAP_NOTE_MAX  4 /*!< Notes the digest lists.                         */
#define ES_RECAP_TEXT_MAX  64 /*!< One note kept for the digest.                  */

/* Dashboard — the `updateDisplays` push (screensUpdates). Matches the echo_ha
 * payload caps so the copy is bounded. */
#define ES_DASH_SCREEN_MAX 4 /*!< Dashboard screens kept (matches the push).  */
#define ES_DASH_TEXT_MAX   8 /*!< Texts on one dashboard screen.              */
#define ES_DASH_TEXT_LEN   48 /*!< Longest dashboard text, NUL included.      */

/* -------------------------------------------------------------------- pages */

/** The five pages of the 10.1" panel, in swipe order. */
typedef enum {
    ES_PAGE_DASHBOARD = 0, /*!< Server dashboard push (screensUpdates).      */
    ES_PAGE_OVERVIEW  = 1, /*!< Timers + active recipe (with its step view). */
    ES_PAGE_RECIPES   = 2, /*!< The recipe library.                          */
    ES_PAGE_SHOPPING  = 3, /*!< The read-only shopping list.                  */
    ES_PAGE_STATUS    = 4, /*!< Device diagnostics.                          */
    ES_PAGE_COUNT
} es_page_t;

/* -------------------------------------------------------------------- model */

/** One kitchen timer card. */
typedef struct {
    bool     live;         /*!< True = counting down; false = a finished ring. */
    char     label[ES_LABEL_MAX];
    uint32_t remaining_ms; /*!< Live only.                                    */
    uint32_t duration_ms;  /*!< Total delay the timer was set for.            */
    uint32_t at_ms;        /*!< Monotonic ms of the push that set it.         */
} es_timer_t;

/** One library row. */
typedef struct {
    char id[ES_ID_MAX];
    char title[ES_TITLE_MAX];
    char summary[ES_SUMMARY_MAX];
} es_recipe_t;

/**
 * The timer one step can start, as the step view's button needs it: `ms == 0`
 * when the step announces no duration (no button), the delay to start otherwise,
 * and the text the button prints (`"1 h 30"`, `"45 min"`).
 *
 * Both come from the server (`stepTimers` of GET /api/cook/<id>), derived with
 * the same `primaryDurationMs()` the voice path uses, and the delay is posted
 * back verbatim to `POST /api/cook/<id>/timer`: the button starts exactly the
 * timer a spoken request would.
 */
typedef struct {
    uint32_t ms;
    char     text[ES_STEP_TIMER_MAX];
} es_step_timer_t;

/** One timer a finished dish's digest lists. */
typedef struct {
    char     label[ES_LABEL_MAX];
    uint32_t ms;
} es_recap_timer_t;

/**
 * The recipe being cooked, with the steps and ingredients the panels show — and,
 * once the dish is done, its recap (`finished`), which the overview prints in
 * place of the step sub-component until the session is closed.
 *
 * `active` and `finished` are never both true: `active` is the live step view,
 * `finished` the digest of a dish that is over. `es_data_active_get()` reports
 * the session for either, so the pages tell "a dish to show" from idle with
 * those two flags.
 */
typedef struct {
    bool active;   /*!< Live: the overview shows the step view.     */
    bool finished; /*!< Done: the overview shows the recap instead. */
    char id[ES_ID_MAX];
    char title[ES_TITLE_MAX];

    int  step_count;
    char steps[ES_STEP_MAX][ES_STEP_TEXT_MAX];
    int  step_index; /*!< Step on screen (0-based). */

    es_step_timer_t step_timer[ES_STEP_MAX]; /*!< Per-step timer button. */

    int  ingredient_count;
    char ingredients[ES_ING_MAX][ES_ING_TEXT_MAX]; /*!< Display-ready lines. */

    /* The recap of a finished dish (the `recap` member of GET /api/cook/<id>):
     * how long it took, what each step lasted, the timers it used and the notes. */
    uint32_t         total_ms; /*!< Opening the recipe to finishing it.     */
    uint32_t         step_ms[ES_STEP_MAX]; /*!< Per-step duration, 0 = instant. */
    int              recap_timer_count;
    es_recap_timer_t recap_timers[ES_RECAP_TIMER_MAX];
    int              note_count;
    char             notes[ES_RECAP_NOTE_MAX][ES_RECAP_TEXT_MAX];
} es_active_t;

/** One read-only shopping-list row. */
typedef struct {
    char name[ES_SHOP_NAME_MAX];
    char qty[ES_SHOP_QTY_MAX]; /*!< Display-ready, e.g. "2 piece". */
    bool taken;                /*!< status == "taken".             */
} es_shop_item_t;

/** One absolutely-positioned text of a dashboard screen. */
typedef struct {
    uint8_t ts;                /*!< Server font multiplier (1..4).            */
    int16_t cx;                /*!< Cursor x in panel px, 0 = flow layout.    */
    int16_t cy;                /*!< Cursor y in panel px, 0 = flow layout.    */
    int16_t r;                 /*!< Rotation in degrees (kept, not rendered). */
    char    v[ES_DASH_TEXT_LEN];
} es_dash_text_t;

/** One dashboard screen: the server key `k` and its texts. */
typedef struct {
    uint8_t        screen; /*!< Server screen key `k`.       */
    uint8_t        count;  /*!< Entries used in `texts`.     */
    es_dash_text_t texts[ES_DASH_TEXT_MAX];
} es_dash_screen_t;

/* --------------------------------------------------------------- data layer */

/** Seed the model (mock data) and subscribe to the WebSocket timer push. */
void es_data_init(void);

/** Replace the timer rack from an ECHO_EVT_TIMERS push (event-loop task). */
void es_data_timers_set(const echo_timers_t *timers);

/** Copy the timer rack; live cards' `remaining_ms` is aged to the call instant
 *  (`at_ms`), so the panel ticks the countdown between pushes. Returns the
 *  count. UI task. */
int  es_data_timers_get(es_timer_t *out, int max);

/** True while the rack holds at least one live countdown. UI task. */
bool es_data_timer_ticking(void);

/** Replace the dashboard from an ECHO_EVT_HA_DISPLAYS push (event-loop task). */
void es_data_displays_set(const echo_ha_displays_t *displays);

/** Copy the dashboard screens. Returns the count. UI task. */
int  es_data_displays_get(es_dash_screen_t *out, int max);

/** Copy the recipe library. Returns the count. UI task. */
int  es_data_recipes_get(es_recipe_t *out, int max);

/** Copy the shopping list. Returns the count. UI task. */
int  es_data_shopping_get(es_shop_item_t *out, int max);

/** Copy the cooking session and report whether the panel has one to show: a
 *  live dish (`active`) *or* a finished one (`finished`, its recap). Only
 *  `false` means idle, so the pages tell the two apart with those flags. UI task. */
bool es_data_active_get(es_active_t *out);

/** Replace the library (REST task). */
void es_data_recipes_set(const es_recipe_t *recipes, int count);

/** Replace the shopping list (REST task). */
void es_data_shopping_set(const es_shop_item_t *items, int count);

/** Replace the active session (REST task). */
void es_data_active_set(const es_active_t *active);

/** Move the active step (clamped) while a dish is cooking; a finished dish shows
 *  a recap and keeps its step. Bumps the revision. UI task. */
void es_data_step_set(int index);

/** Monotonic counter bumped on every model change. UI task. */
uint32_t es_data_rev(void);

/** Ask Charlie to open a recipe (REST, fire-and-forget). Any task. */
esp_err_t es_data_open_recipe(const char *id);

/** Ask Charlie to start a kitchen timer (REST, fire-and-forget). Any task. */
esp_err_t es_data_start_timer(uint32_t ms, const char *label);

/** Ask Charlie to finish the dish (REST, fire-and-forget) and re-read the
 *  session, so the recap lands in the model and the overview paints it. Any task. */
esp_err_t es_data_finish_recipe(void);

/** Ask Charlie to forget the session (REST, fire-and-forget): the panels go back
 *  to their idle state. Any task. */
esp_err_t es_data_close_session(void);

/** Ask Charlie for the library to be re-read (REST). Any task. */
esp_err_t es_data_recipes_refresh(void);

/** Ask Charlie for the shopping list to be re-read (REST). Any task. */
esp_err_t es_data_shopping_refresh(void);

/** Ask Charlie for the active cooking session to be re-read (REST). Any task. */
esp_err_t es_data_active_refresh(void);

/** Move the active step on Charlie (REST, fire-and-forget) *and* locally, so
 *  the panel paints at once and a voice turn finds the same step. Any task. */
esp_err_t es_data_step_post(int index);

/* ---------------------------------------------------------------- navigation */

/** A queued navigation request. */
typedef enum {
    ES_NAV_SWIPE = 0, /*!< Context-sensitive: a step, or a page change. */
    ES_NAV_GOTO,      /*!< Show a page by index (`arg`).                */
} es_nav_kind_t;

/** Queue a navigation request (any task; drained on the UI task). */
void es_nav_post(es_nav_kind_t kind, int arg);

/* --------------------------------------------------------------- main pages */

/** Build the pages on first tick, refresh the visible one after. UI task. */
void    es_pages_tick(void);

/** Show a page by index on the 10.1" panel. UI task. */
esp_err_t es_pages_show(uint8_t index);

/** Page currently shown on the 10.1" panel. UI task. */
uint8_t es_pages_current(void);

/** True when the 10.1" panel currently shows one of our pages. UI task. */
bool es_pages_main_active(void);

/* ---------------------------------------------------------------- aux page */

/** Build the 3.5" view on first tick, refresh it after. UI task. */
void es_aux_tick(void);

/* ------------------------------------------------------------------ header */

/** Register the header's answer subscription. Call before the first tick. */
esp_err_t es_header_init(void);

/** Keep the 10.1" top band up to date. UI task. */
void es_header_tick(void);

/** Height of the band reserved as page top padding, px (0 when disabled). */
int32_t es_header_reserve_px(void);

/* -------------------------------------------------------------------- rest */

/** Start the small REST task that refreshes the library. */
esp_err_t es_rest_start(void);

/** Wake the REST task to run any queued request now. */
void es_rest_wake(void);

/* ------------------------------------------------------------------- colour */

/* Warm kitchen palette (shared by the pages, the aux view and the header). */
#define ES_COL_BG      0x0F1216
#define ES_COL_SURFACE 0x1A222B
#define ES_COL_TEXT    0xF3F1EA
#define ES_COL_MUTED   0x9AA7B4
#define ES_COL_ACCENT  0xE8A33D
#define ES_COL_DONE    0x9E2A2A
#define ES_COL_GOOD    0x4CD07A
#define ES_COL_WARN    0xE0A93B
#define ES_COL_BAD     0xE05B5B

