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
 *   active   the cooking session (REST / cook.* actions)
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

/* Dashboard — the `updateDisplays` push (screensUpdates). Matches the echo_ha
 * payload caps so the copy is bounded. */
#define ES_DASH_SCREEN_MAX 4 /*!< Dashboard screens kept (matches the push).  */
#define ES_DASH_TEXT_MAX   8 /*!< Texts on one dashboard screen.              */
#define ES_DASH_TEXT_LEN   48 /*!< Longest dashboard text, NUL included.      */

/* -------------------------------------------------------------------- pages */

/** The five pages of the 10.1" panel, in swipe order. */
typedef enum {
    ES_PAGE_OVERVIEW = 0, /*!< Timers + active recipe (with its step view). */
    ES_PAGE_RECIPES  = 1, /*!< The recipe library.                          */
    ES_PAGE_SHOPPING = 2, /*!< The read-only shopping list.                  */
    ES_PAGE_STATUS   = 3, /*!< Device diagnostics.                          */
    ES_PAGE_DASHBOARD = 4, /*!< Server dashboard push (screensUpdates).      */
    ES_PAGE_COUNT
} es_page_t;

/* -------------------------------------------------------------------- model */

/** One kitchen timer card. */
typedef struct {
    bool     live;         /*!< True = counting down; false = a finished ring. */
    char     label[ES_LABEL_MAX];
    uint32_t remaining_ms; /*!< Live only.                                    */
    uint32_t duration_ms;  /*!< Total delay the timer was set for.            */
} es_timer_t;

/** One library row. */
typedef struct {
    char id[ES_ID_MAX];
    char title[ES_TITLE_MAX];
    char summary[ES_SUMMARY_MAX];
} es_recipe_t;

/** The recipe being cooked, with the steps and ingredients the panels show. */
typedef struct {
    bool active;
    char id[ES_ID_MAX];
    char title[ES_TITLE_MAX];

    int  step_count;
    char steps[ES_STEP_MAX][ES_STEP_TEXT_MAX];
    int  step_index; /*!< Step on screen (0-based). */

    int  ingredient_count;
    char ingredients[ES_ING_MAX][ES_ING_TEXT_MAX]; /*!< Display-ready lines. */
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

/** Copy the timer rack. Returns the count. UI task. */
int  es_data_timers_get(es_timer_t *out, int max);

/** Replace the dashboard from an ECHO_EVT_HA_DISPLAYS push (event-loop task). */
void es_data_displays_set(const echo_ha_displays_t *displays);

/** Copy the dashboard screens. Returns the count. UI task. */
int  es_data_displays_get(es_dash_screen_t *out, int max);

/** Copy the recipe library. Returns the count. UI task. */
int  es_data_recipes_get(es_recipe_t *out, int max);

/** Copy the shopping list. Returns the count. UI task. */
int  es_data_shopping_get(es_shop_item_t *out, int max);

/** Copy the active cooking session; returns false when nothing is cooking. */
bool es_data_active_get(es_active_t *out);

/** Replace the library (REST task). */
void es_data_recipes_set(const es_recipe_t *recipes, int count);

/** Replace the shopping list (REST task). */
void es_data_shopping_set(const es_shop_item_t *items, int count);

/** Replace the active session (REST task). */
void es_data_active_set(const es_active_t *active);

/** Move the active step (clamped); bumps the revision. UI task. */
void es_data_step_set(int index);

/** Monotonic counter bumped on every model change. UI task. */
uint32_t es_data_rev(void);

/** Ask Charlie to open a recipe (REST, fire-and-forget). Any task. */
esp_err_t es_data_open_recipe(const char *id);

/** Ask Charlie to start a kitchen timer (REST, fire-and-forget). Any task. */
esp_err_t es_data_start_timer(uint32_t ms, const char *label);

/** Ask for the library to be re-read (REST). Any task. */
esp_err_t es_data_recipes_refresh(void);

/** Ask for the shopping list to be re-read (REST). Any task. */
esp_err_t es_data_shopping_refresh(void);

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

