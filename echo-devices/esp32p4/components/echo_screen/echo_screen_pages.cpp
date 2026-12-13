/*
 * The five pages of the 10.1" panel.
 *
 *   Dashboard  the server-drawn dashboard push; a tap cycles its screens (first)
 *   Overview   the active recipe — its step sub-component while it cooks, the recap
 *              of the dish once it is done — plus the timer rack ("Cook")
 *   Recipes    the recipe library; a tap opens a recipe (REST cook.open)
 *   Courses    the read-only shopping list; a tap refreshes it (REST /api/shopping)
 *   Status     device diagnostics (RAM, Wi-Fi, sensors, Charlie link, ...)
 *
 * Every page shares the same skeleton — a growing content column over a fixed
 * nav bar — and reserves the sticky header's height as top padding. A swipe
 * moves to the next/previous page, except on the overview while a recipe is
 * cooking, where it moves through the recipe's steps.
 *
 * All LVGL calls run on the UI task, from the service hook. The page content is
 * rewritten only when the model revision moved (or, for the status page, on a
 * 1 s heartbeat), so the panel is idle between changes.
 */

#include <stdio.h>
#include <string.h>

#include "sdkconfig.h"

#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"

#include "echo_display.h"
#include "echo_ha.h"
#include "echo_screen_internal.h"
#include "echo_ui.h"
#include "echo_wakeword.h"

#include "echo_sensors.h"

#if CONFIG_ECHO_WIFI_ENABLED
#include "echo_wifi.h"
#endif
#if CONFIG_ECHO_AUDIO_ENABLED
#include "echo_audio.h"
#endif

static const char *TAG = "es_pages";

LV_FONT_DECLARE(echo_font_16);
LV_FONT_DECLARE(echo_font_20);
LV_FONT_DECLARE(echo_font_28);
LV_FONT_DECLARE(echo_font_40);

/* ---------------------------------------------------------------- geometry */

#define ES_PAGE_PAD     16
#define ES_NAV_H        80
#define ES_STATUS_ROWS  16
#define ES_TIMER_COLS   3
#define ES_TIMER_ROWS   ((ES_TIMER_MAX + ES_TIMER_COLS - 1) / ES_TIMER_COLS)

/* The recap of a finished dish: a few fixed rows — the total, a line per step, the
 * steps the digest does not list, the timers and the notes. Fixed because the body
 * is not scrollable and nothing may be measured at runtime: a refresh only prints
 * text into rows that already exist. */
#define ES_RECAP_ROWS      7
#define ES_RECAP_STEP_ROWS 4 /*!< Step lines rows 1..4 hold (the last one counts). */
#define ES_RECAP_LINE_MAX  112

/* ------------------------------------------------------------------- state */

static bool      s_built;
static lv_obj_t *s_scr[ES_PAGE_COUNT];
static uint8_t   s_current;
static uint32_t  s_shown_rev = 0xFFFFFFFFu;

/* Nav buttons of every page, indexed page*ES_PAGE_COUNT + target. */
static lv_obj_t *s_nav[ES_PAGE_COUNT * ES_PAGE_COUNT];

/* Overview. */
static lv_obj_t *s_ov_kicker; /* The line over the title: what the page shows. */
static lv_obj_t *s_ov_title;
static lv_obj_t *s_ov_progress;
/* The step sub-component: gone while the digest of a finished dish takes its place. */
static lv_obj_t *s_ov_step_box;
static lv_obj_t *s_ov_step_pos;
static lv_obj_t *s_ov_step_text;
static lv_obj_t *s_ov_step_next;
/* The step's own timer button ("Minuteur 45 min"), up only while the step on screen
 * announces a duration (`step_timer[idx].ms != 0`). */
static lv_obj_t *s_ov_step_timer;
static lv_obj_t *s_ov_step_timer_label;
/* The digest of a finished dish, built where the step view sits. */
static lv_obj_t *s_ov_recap;
static lv_obj_t *s_ov_recap_line[ES_RECAP_ROWS];
/* The action under the rack: "Terminer le plat" while a dish cooks, "Nouvelle
 * recette" once it is done. Neither shows while the panel is idle. */
static lv_obj_t *s_ov_finish;
static lv_obj_t *s_ov_new;
static lv_obj_t *s_ov_timer_time[ES_TIMER_MAX];
static lv_obj_t *s_ov_timer_name[ES_TIMER_MAX];
static lv_obj_t *s_ov_timer_card[ES_TIMER_MAX];
/* The divider + heading above the rack: both go away when no timer is running,
 * so the page is not a lone title over an empty grid of cards. */
static lv_obj_t *s_ov_timers_div;
static lv_obj_t *s_ov_timers_head;

/* Recipes. */
static lv_obj_t *s_rc_row[ES_RECIPE_MAX];
static lv_obj_t *s_rc_title[ES_RECIPE_MAX];
static lv_obj_t *s_rc_summary[ES_RECIPE_MAX];
static lv_obj_t *s_rc_empty;

/* Shopping. */
static lv_obj_t *s_sh_row[ES_SHOP_MAX];
static lv_obj_t *s_sh_dot[ES_SHOP_MAX];
static lv_obj_t *s_sh_name[ES_SHOP_MAX];
static lv_obj_t *s_sh_qty[ES_SHOP_MAX];
static lv_obj_t *s_sh_empty;
static lv_obj_t *s_sh_count;

/* Status. */
static lv_obj_t *s_st_name[ES_STATUS_ROWS];
static lv_obj_t *s_st_value[ES_STATUS_ROWS];
static uint32_t  s_beat_ms;

/* Dashboard (server `updateDisplays` push, 10.1" only). */
static lv_obj_t *s_dash_canvas;
static lv_obj_t *s_dash_label[ES_DASH_TEXT_MAX];
static lv_obj_t *s_dash_hint;
static int       s_dash_screen; /* which pushed screen (array index) is shown */

/* --------------------------------------------------------------- helpers */

static lv_obj_t *es_label(lv_obj_t *parent, const char *text, const lv_font_t *font,
                          uint32_t colour)
{
    lv_obj_t *label = lv_label_create(parent);
    lv_label_set_text(label, text != NULL ? text : "");
    lv_obj_set_style_text_font(label, font, 0);
    lv_obj_set_style_text_color(label, lv_color_hex(colour), 0);
    return label;
}

/* A small round dot: accent (to buy) or green (taken). */
static lv_obj_t *es_dot(lv_obj_t *parent, uint32_t colour)
{
    lv_obj_t *dot = lv_obj_create(parent);
    lv_obj_remove_style_all(dot);
    lv_obj_set_width(dot, 12);
    lv_obj_set_height(dot, 12);
    lv_obj_set_style_radius(dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(dot, lv_color_hex(colour), 0);
    lv_obj_set_style_bg_opa(dot, LV_OPA_COVER, 0);
    lv_obj_set_scrollable(dot, false);
    return dot;
}

static void es_nav_cb(lv_event_t *e)
{
    const int target = (int)(intptr_t)lv_event_get_user_data(e);
    es_nav_post(ES_NAV_GOTO, target);
}

static lv_obj_t *es_make_button(lv_obj_t *parent, const char *text, const lv_font_t *font,
                                lv_event_cb_t cb, void *user)
{
    lv_obj_t *btn = lv_obj_create(parent);
    lv_obj_remove_style_all(btn);
    lv_obj_set_layout(btn, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(btn, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(btn, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    lv_obj_set_style_bg_color(btn, lv_color_hex(ES_COL_SURFACE), 0);
    lv_obj_set_style_bg_opa(btn, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(btn, 14, 0);
    lv_obj_set_style_pad_all(btn, 14, 0);
    lv_obj_set_clickable(btn, true);
    lv_obj_set_scrollable(btn, false);
    if (text != NULL) {
        es_label(btn, text, font != NULL ? font : &echo_font_20, ES_COL_TEXT);
    }
    if (cb != NULL) {
        lv_obj_add_event_cb(btn, cb, LV_EVENT_CLICKED, user);
        lv_obj_set_ext_click_area(btn, 8);
    }
    return btn;
}

/* `MM:SS`, or `H:MM:SS` past the hour. */
static void es_fmt_hms(uint32_t ms, char *out, size_t size)
{
    uint32_t total = (ms + 500u) / 1000u;
    uint32_t h = total / 3600u;
    uint32_t m = (total % 3600u) / 60u;
    uint32_t s = total % 60u;
    snprintf(out, size, "%02u:%02u:%02u", (unsigned)h, (unsigned)m, (unsigned)s);
}

/* ------------------------------------------------------------- page shell */

/* The screen itself: a column (content over nav bar), header height reserved. */
static lv_obj_t *build_shell(lv_display_t *disp)
{
    lv_display_set_default(disp);
    lv_obj_t *scr = lv_obj_create(NULL);
    lv_obj_remove_style_all(scr);
    lv_obj_set_layout(scr, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(scr, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(scr, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START);
    lv_obj_set_scrollable(scr, false);
    lv_obj_set_style_bg_color(scr, lv_color_hex(ES_COL_BG), 0);
    lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);
    lv_obj_set_style_pad_left(scr, ES_PAGE_PAD, 0);
    lv_obj_set_style_pad_right(scr, ES_PAGE_PAD, 0);
    lv_obj_set_style_pad_bottom(scr, ES_PAGE_PAD, 0);
    lv_obj_set_style_pad_top(scr, es_header_reserve_px() + ES_PAGE_PAD, 0);
    lv_obj_set_style_pad_row(scr, 12, 0);
    return scr;
}

/* The content column: it takes every pixel the nav bar does not. */
static lv_obj_t *build_body(lv_obj_t *scr)
{
    lv_obj_t *body = lv_obj_create(scr);
    lv_obj_remove_style_all(body);
    lv_obj_set_layout(body, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(body, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(body, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START);
    lv_obj_set_width(body, LV_PCT(100));
    lv_obj_set_style_flex_grow(body, 1, 0);
    lv_obj_set_style_pad_row(body, 12, 0);
    lv_obj_set_scrollable(body, false);
    return body;
}

/* The nav bar: the same five buttons on every page. */
static void build_nav_bar(lv_obj_t *scr, uint8_t page)
{
    static const char *const LABELS[ES_PAGE_COUNT] = {"Dashboard", "Cook", "Recettes", "Courses",
                                                     "Status"};

    lv_obj_t *bar = lv_obj_create(scr);
    lv_obj_remove_style_all(bar);
    lv_obj_set_layout(bar, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(bar, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(bar, LV_FLEX_ALIGN_SPACE_BETWEEN, LV_FLEX_ALIGN_CENTER,
                          LV_FLEX_ALIGN_CENTER);
    lv_obj_set_width(bar, LV_PCT(100));
    lv_obj_set_height(bar, ES_NAV_H - 16);
    lv_obj_set_style_pad_column(bar, 12, 0);
    lv_obj_set_scrollable(bar, false);

    for (uint8_t target = 0; target < ES_PAGE_COUNT; target++) {
        lv_obj_t *btn = es_make_button(bar, LABELS[target], &echo_font_20, es_nav_cb,
                                       (void *)(intptr_t)target);
        lv_obj_set_style_flex_grow(btn, 1, 0);
        lv_obj_set_height(btn, LV_PCT(100));
        lv_obj_set_style_pad_all(btn, 0, 0);
        s_nav[page * ES_PAGE_COUNT + target] = btn;
    }
}

static lv_obj_t *build_divider(lv_obj_t *parent)
{
    lv_obj_t *line = lv_obj_create(parent);
    lv_obj_remove_style_all(line);
    lv_obj_set_width(line, LV_PCT(100));
    lv_obj_set_height(line, 1);
    lv_obj_set_style_bg_color(line, lv_color_hex(ES_COL_SURFACE), 0);
    lv_obj_set_style_bg_opa(line, LV_OPA_COVER, 0);
    lv_obj_set_scrollable(line, false);
    return line;
}

/* ---------------------------------------------------------- overview page */

/*
 * The step view's timer button: start the timer the step announces. The delay
 * comes from the model — the server derived it with the same `primaryDurationMs()`
 * as the voice path, so a tap starts exactly what "mets un minuteur" would — and
 * the label is the step ("Etape 2"), which the timers service swaps by label:
 * pressing again restarts *this* step's timer and never cancels another's.
 */
static void step_timer_cb(lv_event_t *e)
{
    (void)e;
    es_active_t a;
    if (!es_data_active_get(&a) || !a.active) {
        return;
    }
    const int idx = a.step_index;
    if (idx < 0 || idx >= a.step_count || a.step_timer[idx].ms == 0) {
        return;
    }
    char label[ES_LABEL_MAX];
    snprintf(label, sizeof(label), "Etape %d", idx + 1);
    (void)es_data_start_timer(a.step_timer[idx].ms, label);
}

/*
 * "Terminer le plat": Charlie stamps the end and publishes the recap. The REST
 * task re-reads the session right away, so the digest comes up one round trip
 * later and the panel never guesses what the recap holds.
 */
static void finish_cb(lv_event_t *e)
{
    (void)e;
    (void)es_data_finish_recipe();
}

/* "Nouvelle recette": the session is forgotten on Charlie and the library comes
 * up, where the next recipe is picked. */
static void new_recipe_cb(lv_event_t *e)
{
    (void)e;
    (void)es_data_close_session();
    es_nav_post(ES_NAV_GOTO, ES_PAGE_RECIPES);
}

static void build_overview(lv_obj_t *body)
{
    s_ov_kicker = es_label(body, "", &echo_font_16, ES_COL_MUTED);
    s_ov_title = es_label(body, "", &echo_font_28, ES_COL_TEXT);
    lv_obj_set_width(s_ov_title, LV_PCT(100));
    s_ov_progress = es_label(body, "", &echo_font_16, ES_COL_MUTED);

    s_ov_step_box = lv_obj_create(body);
    lv_obj_t *step = s_ov_step_box;
    lv_obj_remove_style_all(step);
    lv_obj_set_layout(step, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(step, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(step, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START);
    lv_obj_set_width(step, LV_PCT(100));
    lv_obj_set_style_flex_grow(step, 1, 0);
    lv_obj_set_style_pad_row(step, 10, 0);
    lv_obj_set_scrollable(step, false);
    s_ov_step_pos = es_label(step, "", &echo_font_20, ES_COL_ACCENT);
    s_ov_step_text = es_label(step, "", &echo_font_28, ES_COL_TEXT);
    lv_obj_set_width(s_ov_step_text, LV_PCT(100));
    lv_label_set_long_mode(s_ov_step_text, LV_LABEL_LONG_MODE_WRAP);
    s_ov_step_next = es_label(step, "", &echo_font_16, ES_COL_MUTED);
    lv_obj_set_width(s_ov_step_next, LV_PCT(100));
    lv_label_set_long_mode(s_ov_step_next, LV_LABEL_LONG_MODE_WRAP);

    /* The step's timer button: a full-width row, built once and hidden while the
     * step on screen announces no duration. */
    s_ov_step_timer = lv_obj_create(step);
    lv_obj_remove_style_all(s_ov_step_timer);
    lv_obj_set_layout(s_ov_step_timer, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(s_ov_step_timer, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(s_ov_step_timer, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER,
                          LV_FLEX_ALIGN_CENTER);
    lv_obj_set_width(s_ov_step_timer, LV_PCT(100));
    lv_obj_set_style_bg_color(s_ov_step_timer, lv_color_hex(ES_COL_SURFACE), 0);
    lv_obj_set_style_bg_opa(s_ov_step_timer, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(s_ov_step_timer, 14, 0);
    lv_obj_set_style_pad_all(s_ov_step_timer, 14, 0);
    lv_obj_set_clickable(s_ov_step_timer, true);
    lv_obj_set_scrollable(s_ov_step_timer, false);
    lv_obj_add_event_cb(s_ov_step_timer, step_timer_cb, LV_EVENT_CLICKED, NULL);
    lv_obj_set_ext_click_area(s_ov_step_timer, 8);
    lv_obj_set_hidden(s_ov_step_timer, true);
    s_ov_step_timer_label = es_label(s_ov_step_timer, "", &echo_font_20, ES_COL_ACCENT);

    /* The digest of a finished dish: built where the step view sits, hidden while a
     * dish cooks. Every row exists from the start — the body does not scroll — so a
     * refresh only prints text into rows that are already laid out. */
    s_ov_recap = lv_obj_create(body);
    lv_obj_remove_style_all(s_ov_recap);
    lv_obj_set_layout(s_ov_recap, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(s_ov_recap, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(s_ov_recap, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START,
                          LV_FLEX_ALIGN_START);
    lv_obj_set_width(s_ov_recap, LV_PCT(100));
    lv_obj_set_style_flex_grow(s_ov_recap, 1, 0);
    lv_obj_set_style_pad_row(s_ov_recap, 10, 0);
    lv_obj_set_scrollable(s_ov_recap, false);
    lv_obj_set_hidden(s_ov_recap, true);
    for (int i = 0; i < ES_RECAP_ROWS; i++) {
        s_ov_recap_line[i] = es_label(s_ov_recap, "", &echo_font_20, ES_COL_TEXT);
        lv_obj_set_width(s_ov_recap_line[i], LV_PCT(100));
    }

    s_ov_timers_div = build_divider(body);
    s_ov_timers_head = es_label(body, "Minuteurs", &echo_font_16, ES_COL_MUTED);

    for (int r = 0; r < ES_TIMER_ROWS; r++) {
        lv_obj_t *row = lv_obj_create(body);
        lv_obj_remove_style_all(row);
        lv_obj_set_layout(row, LV_LAYOUT_FLEX);
        lv_obj_set_flex_flow(row, LV_FLEX_FLOW_ROW);
        lv_obj_set_flex_align(row, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START);
        lv_obj_set_width(row, LV_PCT(100));
        lv_obj_set_style_pad_column(row, 12, 0);
        lv_obj_set_scrollable(row, false);

        for (int c = 0; c < ES_TIMER_COLS; c++) {
            int i = r * ES_TIMER_COLS + c;
            if (i >= ES_TIMER_MAX) {
                break;
            }
            lv_obj_t *card = lv_obj_create(row);
            lv_obj_remove_style_all(card);
            lv_obj_set_layout(card, LV_LAYOUT_FLEX);
            lv_obj_set_flex_flow(card, LV_FLEX_FLOW_COLUMN);
            lv_obj_set_flex_align(card, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER,
                                  LV_FLEX_ALIGN_CENTER);
            lv_obj_set_style_flex_grow(card, 1, 0);
            lv_obj_set_height(card, LV_SIZE_CONTENT);
            lv_obj_set_style_bg_color(card, lv_color_hex(ES_COL_SURFACE), 0);
            lv_obj_set_style_bg_opa(card, LV_OPA_COVER, 0);
            lv_obj_set_style_radius(card, 14, 0);
            lv_obj_set_style_pad_all(card, 12, 0);
            lv_obj_set_style_pad_row(card, 4, 0);
            lv_obj_set_scrollable(card, false);

            s_ov_timer_time[i] = es_label(card, "", &echo_font_28, ES_COL_TEXT);
            lv_obj_set_style_text_align(s_ov_timer_time[i], LV_TEXT_ALIGN_CENTER, 0);
            lv_obj_set_width(s_ov_timer_time[i], LV_PCT(100));
            s_ov_timer_name[i] = es_label(card, "", &echo_font_16, ES_COL_MUTED);
            lv_obj_set_style_text_align(s_ov_timer_name[i], LV_TEXT_ALIGN_CENTER, 0);
            lv_obj_set_width(s_ov_timer_name[i], LV_PCT(100));
            s_ov_timer_card[i] = card;
        }
    }

    /* The action under the rack: the dish is over ("Terminer le plat") or the cook
     * moves on ("Nouvelle recette"). Idle: neither — the page just says to pick a
     * recipe, and the library is a nav tab ("Recettes"). */
    s_ov_finish = es_make_button(body, "Terminer le plat", &echo_font_20, finish_cb, NULL);
    lv_obj_set_width(s_ov_finish, LV_PCT(100));
    lv_obj_set_style_pad_ver(s_ov_finish, 13, 0);
    lv_obj_set_hidden(s_ov_finish, true);

    s_ov_new = es_make_button(body, "Nouvelle recette", &echo_font_20, new_recipe_cb, NULL);
    lv_obj_set_width(s_ov_new, LV_PCT(100));
    lv_obj_set_style_pad_ver(s_ov_new, 13, 0);
    lv_obj_set_hidden(s_ov_new, true);
}

/* ----------------------------------------------------------- recipes page */

static void recipe_tap_cb(lv_event_t *e)
{
    const int idx = (int)(intptr_t)lv_event_get_user_data(e);
    es_recipe_t list[ES_RECIPE_MAX];
    int         n = es_data_recipes_get(list, ES_RECIPE_MAX);
    if (idx >= 0 && idx < n && list[idx].id[0] != '\0') {
        (void)es_data_open_recipe(list[idx].id);
    }
    es_nav_post(ES_NAV_GOTO, ES_PAGE_OVERVIEW);
}

static void refresh_cb(lv_event_t *e)
{
    (void)e;
    (void)es_data_recipes_refresh();
}

static void build_recipes(lv_obj_t *body)
{
    es_label(body, "Recettes", &echo_font_28, ES_COL_TEXT);
    es_label(body, "Les plus recentes", &echo_font_16, ES_COL_MUTED);

    lv_obj_t *list = lv_obj_create(body);
    lv_obj_remove_style_all(list);
    lv_obj_set_layout(list, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(list, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(list, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START);
    lv_obj_set_width(list, LV_PCT(100));
    lv_obj_set_style_flex_grow(list, 1, 0);
    lv_obj_set_style_pad_row(list, 10, 0);
    lv_obj_set_scroll_dir(list, LV_DIR_VER);

    for (int i = 0; i < ES_RECIPE_MAX; i++) {
        lv_obj_t *card = lv_obj_create(list);
        lv_obj_remove_style_all(card);
        lv_obj_set_layout(card, LV_LAYOUT_FLEX);
        lv_obj_set_flex_flow(card, LV_FLEX_FLOW_COLUMN);
        lv_obj_set_flex_align(card, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START,
                              LV_FLEX_ALIGN_START);
        lv_obj_set_width(card, LV_PCT(100));
        lv_obj_set_style_bg_color(card, lv_color_hex(ES_COL_SURFACE), 0);
        lv_obj_set_style_bg_opa(card, LV_OPA_COVER, 0);
        lv_obj_set_style_radius(card, 14, 0);
        lv_obj_set_style_pad_all(card, 16, 0);
        lv_obj_set_style_pad_row(card, 4, 0);
        lv_obj_set_clickable(card, true);
        lv_obj_set_scrollable(card, false);
        lv_obj_set_ext_click_area(card, 4);
        lv_obj_add_event_cb(card, recipe_tap_cb, LV_EVENT_CLICKED, (void *)(intptr_t)i);

        s_rc_title[i] = es_label(card, "", &echo_font_20, ES_COL_TEXT);
        lv_obj_set_width(s_rc_title[i], LV_PCT(100));
        s_rc_summary[i] = es_label(card, "", &echo_font_16, ES_COL_MUTED);
        lv_obj_set_width(s_rc_summary[i], LV_PCT(100));
        lv_label_set_long_mode(s_rc_summary[i], LV_LABEL_LONG_MODE_WRAP);
        s_rc_row[i] = card;
    }

    s_rc_empty = es_label(list, "Aucune recette enregistree.", &echo_font_20, ES_COL_MUTED);
    lv_obj_set_width(s_rc_empty, LV_PCT(100));

    lv_obj_t *refresh = es_make_button(body, "Rafraichir", &echo_font_20, refresh_cb, NULL);
    lv_obj_set_width(refresh, LV_PCT(100));
    lv_obj_set_style_pad_ver(refresh, 13, 0);
}

/* ----------------------------------------------------------- shopping page */

static void refresh_shop_cb(lv_event_t *e)
{
    (void)e;
    (void)es_data_shopping_refresh();
}

static void build_shopping(lv_obj_t *body)
{
    es_label(body, "Courses", &echo_font_28, ES_COL_TEXT);
    s_sh_count = es_label(body, "", &echo_font_16, ES_COL_MUTED);

    lv_obj_t *list = lv_obj_create(body);
    lv_obj_remove_style_all(list);
    lv_obj_set_layout(list, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(list, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(list, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START);
    lv_obj_set_width(list, LV_PCT(100));
    lv_obj_set_style_flex_grow(list, 1, 0);
    lv_obj_set_style_pad_row(list, 5, 0);
    lv_obj_set_scroll_dir(list, LV_DIR_VER);

    for (int i = 0; i < ES_SHOP_MAX; i++) {
        lv_obj_t *row = lv_obj_create(list);
        lv_obj_remove_style_all(row);
        lv_obj_set_layout(row, LV_LAYOUT_FLEX);
        lv_obj_set_flex_flow(row, LV_FLEX_FLOW_ROW);
        lv_obj_set_flex_align(row, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
        lv_obj_set_width(row, LV_PCT(100));
        lv_obj_set_style_bg_color(row, lv_color_hex(ES_COL_SURFACE), 0);
        lv_obj_set_style_bg_opa(row, LV_OPA_COVER, 0);
        lv_obj_set_style_radius(row, 10, 0);
        /* Compact rows: the ~56 px card was mostly a 16 px pad around a 24 px
         * line, so halving both (4 px vertical pad, a 16 px name) halves the
         * row to ~28 px. Horizontal padding stays roomy. */
        lv_obj_set_style_pad_hor(row, 14, 0);
        lv_obj_set_style_pad_ver(row, 4, 0);
        lv_obj_set_style_pad_column(row, 12, 0);
        lv_obj_set_scrollable(row, false);

        s_sh_dot[i] = es_dot(row, ES_COL_ACCENT);
        s_sh_name[i] = es_label(row, "", &echo_font_16, ES_COL_TEXT);
        lv_obj_set_style_flex_grow(s_sh_name[i], 1, 0);
        lv_label_set_long_mode(s_sh_name[i], LV_LABEL_LONG_WRAP);
        s_sh_qty[i] = es_label(row, "", &echo_font_16, ES_COL_MUTED);
        lv_obj_set_style_text_align(s_sh_qty[i], LV_TEXT_ALIGN_RIGHT, 0);
        s_sh_row[i] = row;
    }

    s_sh_empty = es_label(list, "Liste vide.", &echo_font_20, ES_COL_MUTED);
    lv_obj_set_width(s_sh_empty, LV_PCT(100));

    lv_obj_t *refresh = es_make_button(body, "Rafraichir", &echo_font_20, refresh_shop_cb, NULL);
    lv_obj_set_width(refresh, LV_PCT(100));
    lv_obj_set_style_pad_ver(refresh, 13, 0);
}

/* ------------------------------------------------------------- status page */

static void build_status(lv_obj_t *body)
{
    es_label(body, "Etat", &echo_font_28, ES_COL_TEXT);

    lv_obj_t *list = lv_obj_create(body);
    lv_obj_remove_style_all(list);
    lv_obj_set_layout(list, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(list, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(list, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START);
    lv_obj_set_width(list, LV_PCT(100));
    lv_obj_set_style_flex_grow(list, 1, 0);
    lv_obj_set_style_pad_row(list, 10, 0);
    lv_obj_set_scroll_dir(list, LV_DIR_VER);

    for (int i = 0; i < ES_STATUS_ROWS; i++) {
        lv_obj_t *row = lv_obj_create(list);
        lv_obj_remove_style_all(row);
        lv_obj_set_layout(row, LV_LAYOUT_FLEX);
        lv_obj_set_flex_flow(row, LV_FLEX_FLOW_ROW);
        lv_obj_set_flex_align(row, LV_FLEX_ALIGN_SPACE_BETWEEN, LV_FLEX_ALIGN_CENTER,
                              LV_FLEX_ALIGN_CENTER);
        lv_obj_set_width(row, LV_PCT(100));
        /* One compact line, exactly like the boot status screen: without an
         * explicit height a bare lv_obj falls back to the class default
         * (LV_DPI_DEF px), which leaves each row much taller than its text. */
        lv_obj_set_height(row, LV_SIZE_CONTENT);
        lv_obj_set_style_pad_all(row, 0, 0);
        lv_obj_set_style_pad_column(row, 8, 0);
        lv_obj_set_scrollable(row, false);
        s_st_name[i] = es_label(row, "", &echo_font_16, ES_COL_MUTED);
        s_st_value[i] = es_label(row, "", &echo_font_16, ES_COL_TEXT);
    }
}

/* One diagnostic row. */
typedef struct {
    const char *name;
    char        value[40];
    uint32_t    colour;
} status_fact_t;

static void status_set(status_fact_t *f, const char *name, const char *value, uint32_t colour)
{
    f->name = name;
    snprintf(f->value, sizeof(f->value), "%s", value != NULL ? value : "");
    f->colour = colour;
}

/* Collect the diagnostic rows. Same facts as the boot status screen. */
static int collect_status(status_fact_t *f, int max)
{
    int  n = 0;
    char buf[40];

    if (n < max) { /* Uptime */
        uint32_t secs = (uint32_t)(esp_timer_get_time() / 1000000LL);
        snprintf(buf, sizeof(buf), "%uh %02um %02us", (unsigned)(secs / 3600),
                 (unsigned)((secs / 60) % 60), (unsigned)(secs % 60));
        status_set(&f[n++], "Uptime", buf, ES_COL_TEXT);
    }

    if (n < max) { /* Internal RAM */
        size_t free_kb = heap_caps_get_free_size(MALLOC_CAP_INTERNAL) / 1024;
        size_t tot_kb = heap_caps_get_total_size(MALLOC_CAP_INTERNAL) / 1024;
        snprintf(buf, sizeof(buf), "%u / %u KB", (unsigned)free_kb, (unsigned)tot_kb);
        status_set(&f[n++], "RAM libre", buf, free_kb < 32 ? ES_COL_WARN : ES_COL_GOOD);
    }

    if (n < max) { /* PSRAM */
        size_t tot_kb = heap_caps_get_total_size(MALLOC_CAP_SPIRAM) / 1024;
        if (tot_kb == 0) {
            status_set(&f[n++], "PSRAM", "absente", ES_COL_WARN);
        } else {
            size_t free_kb = heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024;
            snprintf(buf, sizeof(buf), "%u / %u KB", (unsigned)free_kb, (unsigned)tot_kb);
            status_set(&f[n++], "PSRAM", buf, ES_COL_GOOD);
        }
    }

    if (n < max) { /* Wi-Fi */
#if CONFIG_ECHO_WIFI_ENABLED
        if (echo_wifi_config_mode_active()) {
            char ap[16] = {};
            echo_wifi_ap_ip(ap, sizeof(ap));
            snprintf(buf, sizeof(buf), "setup %s", ap);
            status_set(&f[n++], "Wi-Fi", buf, ES_COL_WARN);
        } else if (echo_wifi_is_connected()) {
            char ip[16] = {};
            echo_wifi_get_ip(ip, sizeof(ip));
            snprintf(buf, sizeof(buf), "%s %ddBm", ip, (int)echo_wifi_rssi());
            status_set(&f[n++], "Wi-Fi", buf, ES_COL_GOOD);
        } else {
            snprintf(buf, sizeof(buf), "\"%s\" (retry %ld)", echo_wifi_ssid(),
                     (long)echo_wifi_retry_count());
            status_set(&f[n++], "Wi-Fi", buf, ES_COL_WARN);
        }
#else
        status_set(&f[n++], "Wi-Fi", "desactive", ES_COL_MUTED);
#endif
    }

    if (n < max) { /* Time */
#if CONFIG_ECHO_WIFI_ENABLED
        char t[16];
        if (echo_wifi_time_str(t, sizeof(t)) == ESP_OK) {
            status_set(&f[n++], "Heure", t, ES_COL_GOOD);
        } else {
            status_set(&f[n++], "Heure", "non synchronisee", ES_COL_WARN);
        }
#else
        status_set(&f[n++], "Heure", "sans Wi-Fi", ES_COL_MUTED);
#endif
    }

    if (n < max) { /* Panels + touch */
        bool main_up = echo_display_ready(ECHO_DISPLAY_MAIN);
        status_set(&f[n++], "Ecran 10.1\"", main_up ? "pret" : "hors service",
                   main_up ? ES_COL_GOOD : ES_COL_BAD);
        bool touch = echo_display_touch_ready();
        status_set(&f[n++], "Tactile", touch ? "pret" : "hors service",
                   touch ? ES_COL_GOOD : ES_COL_WARN);
    }

    if (n < max) { /* Sensors */
        bool temp_ready = echo_sensors_temperature_ready();
        status_set(&f[n++], "Temperature", temp_ready ? "prete" : "hors service",
                   temp_ready ? ES_COL_GOOD : ES_COL_WARN);
        bool gest = echo_sensors_gesture_ready();
        status_set(&f[n++], "Gestes", gest ? "prets" : "hors service",
                   gest ? ES_COL_GOOD : ES_COL_WARN);
    }

    if (n < max) { /* Audio */
#if CONFIG_ECHO_AUDIO_ENABLED
        bool audio = echo_audio_is_ready();
        status_set(&f[n++], "Audio", audio ? "pret" : "hors service",
                   audio ? ES_COL_GOOD : ES_COL_BAD);
#else
        status_set(&f[n++], "Audio", "desactive", ES_COL_MUTED);
#endif
    }

    if (n < max) { /* Wake word + Charlie */
        bool ww = echo_wakeword_is_ready();
        status_set(&f[n++], "Mot de reveil", ww ? "pret" : "inactif",
                   ww ? ES_COL_GOOD : ES_COL_MUTED);
        bool ha = echo_ha_is_connected();
        status_set(&f[n++], "Charlie", ha ? "connecte" : "hors ligne",
                   ha ? ES_COL_GOOD : ES_COL_MUTED);
    }

    return n;
}

/* ------------------------------------------------------- dashboard page */

/* Map the server's `ts` multiplier to one of the panel's fonts (1 -> small,
 * 4 -> large). Anything above 4 reuses the largest. */
static const lv_font_t *dashboard_font(uint8_t ts)
{
    switch (ts) {
    case 0:
    case 1:
        return &echo_font_16;
    case 2:
        return &echo_font_20;
    case 3:
        return &echo_font_28;
    default:
        return &echo_font_40;
    }
}

/* Paint the screen `s_dash_screen` of the pushed dashboard. A screen is a list of
 * texts; those with a `cx`/`cy` are placed at that pixel, the others flow down
 * from the top. `r` (rotation) is kept in the model but not rendered yet. */
static void refresh_dashboard(void)
{
    static es_dash_screen_t screens[ES_DASH_SCREEN_MAX];
    const int               n = es_data_displays_get(screens, ES_DASH_SCREEN_MAX);

    if (n <= 0) {
        for (int i = 0; i < ES_DASH_TEXT_MAX; i++) {
            lv_obj_set_hidden(s_dash_label[i], true);
        }
        lv_label_set_text(s_dash_hint, "");
        return;
    }
    if (s_dash_screen >= n) {
        s_dash_screen = 0;
    }

    const es_dash_screen_t *sc = &screens[s_dash_screen];
    int32_t                 flow_y = 0;
    for (int i = 0; i < ES_DASH_TEXT_MAX; i++) {
        if (i < sc->count) {
            const es_dash_text_t *t = &sc->texts[i];
            lv_label_set_text(s_dash_label[i], t->v);
            lv_obj_set_style_text_font(s_dash_label[i], dashboard_font(t->ts), 0);
            if (t->cx != 0 || t->cy != 0) {
                lv_obj_set_pos(s_dash_label[i], t->cx, t->cy);
            } else {
                lv_obj_set_pos(s_dash_label[i], 0, flow_y);
                flow_y += t->ts >= 3 ? 48 : (t->ts >= 2 ? 34 : 26);
            }
            lv_obj_set_hidden(s_dash_label[i], false);
        } else {
            lv_obj_set_hidden(s_dash_label[i], true);
        }
    }

    char hint[24];
    snprintf(hint, sizeof(hint), "%d/%d", s_dash_screen + 1, n);
    lv_label_set_text(s_dash_hint, hint);
}

/* A tap anywhere on the dashboard advances to the next pushed screen (wrapping).
 * Swipes still change pages, handled by the shell. */
static void dash_next_cb(lv_event_t *e)
{
    (void)e;
    s_dash_screen++;
    refresh_dashboard();
}

static void build_dashboard(lv_obj_t *parent)
{
    s_dash_canvas = lv_obj_create(parent);
    lv_obj_remove_style_all(s_dash_canvas);
    lv_obj_set_width(s_dash_canvas, LV_PCT(100));
    lv_obj_set_style_flex_grow(s_dash_canvas, 1, 0);
    lv_obj_set_style_bg_color(s_dash_canvas, lv_color_hex(ES_COL_BG), 0);
    lv_obj_set_style_bg_opa(s_dash_canvas, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(s_dash_canvas, 0, 0);
    lv_obj_set_style_pad_all(s_dash_canvas, 0, 0);
    lv_obj_set_scrollable(s_dash_canvas, false);
    lv_obj_set_clickable(s_dash_canvas, true);
    lv_obj_add_event_cb(s_dash_canvas, dash_next_cb, LV_EVENT_CLICKED, NULL);

    for (int i = 0; i < ES_DASH_TEXT_MAX; i++) {
        lv_obj_t *label = lv_label_create(s_dash_canvas);
        lv_obj_set_style_text_font(label, &echo_font_20, 0);
        lv_obj_set_style_text_color(label, lv_color_hex(ES_COL_TEXT), 0);
        lv_label_set_text(label, "");
        lv_obj_set_hidden(label, true);
        s_dash_label[i] = label;
    }

    s_dash_hint = es_label(s_dash_canvas, "", &echo_font_16, ES_COL_MUTED);
    lv_obj_align(s_dash_hint, LV_ALIGN_TOP_RIGHT, -8, 8);

    s_dash_screen = 0;
}

/* --------------------------------------------------------------- refresh */

/*
 * The digest of a finished dish: what it cost, what each step lasted, the timers it
 * used and what the cook said. The title above already names the recipe, so row 0 is
 * the total, rows 1..ES_RECAP_STEP_ROWS are the steps — the first few, with the last
 * row counting those the digest does not list — then one row for the timers and one
 * for the notes. A row the digest does not fill is emptied: the rows are the layout,
 * not the content, and nothing here is measured.
 */
static void refresh_recap(const es_active_t *a)
{
    char line[ES_RECAP_LINE_MAX];

    char total[16];
    es_fmt_hms(a->total_ms, total, sizeof(total));
    snprintf(line, sizeof(line), "Duree totale : %s", total);
    lv_label_set_text(s_ov_recap_line[0], line);

    /* A step nobody reached has no measured time — the server's recap says so with
     * `ms: 0` — and is reported as such, not as an instant step. */
    const int listed = a->step_count > ES_RECAP_STEP_ROWS ? ES_RECAP_STEP_ROWS - 1 : a->step_count;
    int       used   = 1;
    for (int i = 0; i < listed && used < ES_RECAP_ROWS; i++) {
        if (a->step_ms[i] > 0) {
            char ms[16];
            es_fmt_hms(a->step_ms[i], ms, sizeof(ms));
            snprintf(line, sizeof(line), "Etape %d : %s", i + 1, ms);
        } else {
            snprintf(line, sizeof(line), "Etape %d : non faite", i + 1);
        }
        lv_label_set_text(s_ov_recap_line[used++], line);
    }
    if (a->step_count > listed && used < ES_RECAP_ROWS) {
        snprintf(line, sizeof(line), "+ %d etapes", a->step_count - listed);
        lv_label_set_text(s_ov_recap_line[used++], line);
    }

    /* The timers the dish used, then what the cook noted: appended into one line each
     * and cut at what the line holds, rather than in the middle of an entry. */
    if (a->recap_timer_count > 0 && used < ES_RECAP_ROWS) {
        snprintf(line, sizeof(line), "Minuteurs : ");
        size_t at = strlen(line);
        for (int i = 0; i < a->recap_timer_count; i++) {
            char        one[ES_LABEL_MAX + 24];
            char        ms[16];
            const char *name = a->recap_timers[i].label[0] ? a->recap_timers[i].label : "Minuteur";
            es_fmt_hms(a->recap_timers[i].ms, ms, sizeof(ms));
            snprintf(one, sizeof(one), "%s%s (%s)", i > 0 ? ", " : "", name, ms);
            const size_t len = strlen(one);
            if (at + len + 1 > sizeof(line)) {
                break;
            }
            memcpy(line + at, one, len + 1);
            at += len;
        }
        lv_label_set_text(s_ov_recap_line[used++], line);
    }
    if (a->note_count > 0 && used < ES_RECAP_ROWS) {
        snprintf(line, sizeof(line), "Notes : ");
        size_t at = strlen(line);
        for (int i = 0; i < a->note_count; i++) {
            const char  *sep = i > 0 ? " - " : "";
            const size_t need = strlen(sep) + strlen(a->notes[i]) + 1;
            if (at + need > sizeof(line)) {
                break;
            }
            at += (size_t)snprintf(line + at, sizeof(line) - at, "%s%s", sep, a->notes[i]);
        }
        lv_label_set_text(s_ov_recap_line[used++], line);
    }

    for (int i = used; i < ES_RECAP_ROWS; i++) {
        lv_label_set_text(s_ov_recap_line[i], "");
    }
}

/*
 * The overview in its three states, all read from the model the panels share: a dish
 * *cooking* (the step view, the step's own timer button and "Terminer le plat"), a
 * dish *done* (its digest and "Nouvelle recette") and *idle* (the hint, no action —
 * the library is a nav tab). The timer rack is the same in all three, so it is
 * refreshed after the state-specific part.
 */
static void refresh_overview(void)
{
    es_active_t a;
    const bool  present = es_data_active_get(&a);
    const bool  cooking = present && a.active && a.step_count > 0;
    const bool  done    = present && a.finished && a.step_count > 0;

    lv_obj_set_hidden(s_ov_step_box, !cooking);
    lv_obj_set_hidden(s_ov_recap, !done);
    lv_obj_set_hidden(s_ov_finish, !cooking);
    lv_obj_set_hidden(s_ov_new, !done);

    if (cooking) {
        int idx = a.step_index;
        if (idx < 0) {
            idx = 0;
        } else if (idx >= a.step_count) {
            idx = a.step_count - 1;
        }
        char buf[ES_STEP_TEXT_MAX + 16];
        lv_label_set_text(s_ov_kicker, "Recette en cours");
        lv_label_set_text(s_ov_title, a.title);
        snprintf(buf, sizeof(buf), "%d/%d", idx + 1, a.step_count);
        lv_label_set_text(s_ov_progress, buf);
        snprintf(buf, sizeof(buf), "Etape %d/%d", idx + 1, a.step_count);
        lv_label_set_text(s_ov_step_pos, buf);
        lv_label_set_text(s_ov_step_text, a.steps[idx]);
        if (idx + 1 < a.step_count) {
            snprintf(buf, sizeof(buf), "Ensuite : %s", a.steps[idx + 1]);
            lv_label_set_text(s_ov_step_next, buf);
        } else {
            lv_label_set_text(s_ov_step_next, "Derniere etape");
        }

        /* Whether this step has a timer to start is the server's call: it derived
         * `step_timer[idx]` from the same durations the voice path reads. */
        if (a.step_timer[idx].ms > 0) {
            snprintf(buf, sizeof(buf), "Minuteur %s", a.step_timer[idx].text);
            lv_label_set_text(s_ov_step_timer_label, buf);
            lv_obj_set_hidden(s_ov_step_timer, false);
        } else {
            lv_obj_set_hidden(s_ov_step_timer, true);
        }
    } else if (done) {
        lv_label_set_text(s_ov_kicker, "Recette terminee");
        lv_label_set_text(s_ov_title, a.title);
        lv_label_set_text(s_ov_progress, "");
        refresh_recap(&a);
    } else {
        lv_label_set_text(s_ov_kicker, "Cuisine");
        lv_label_set_text(s_ov_title, "Aucune recette en cours");
        lv_label_set_text(s_ov_progress, "");
        lv_label_set_text(s_ov_step_pos, "");
        lv_label_set_text(s_ov_step_text, "Choisissez une recette pour commencer.");
        lv_label_set_text(s_ov_step_next, "");
    }

    es_timer_t timers[ES_TIMER_MAX];
    const int  n = es_data_timers_get(timers, ES_TIMER_MAX);
    for (int i = 0; i < ES_TIMER_MAX; i++) {
        if (i < n) {
            char     t[16];
            uint32_t ms = timers[i].live ? timers[i].remaining_ms : timers[i].duration_ms;
            es_fmt_hms(ms, t, sizeof(t));
            lv_label_set_text(s_ov_timer_time[i], t);
            lv_obj_set_style_text_color(s_ov_timer_time[i],
                                        lv_color_hex(timers[i].live ? ES_COL_TEXT : ES_COL_DONE), 0);
            lv_label_set_text(s_ov_timer_name[i], timers[i].label[0] ? timers[i].label : "Minuteur");
            lv_obj_set_hidden(s_ov_timer_card[i], false);
        } else {
            lv_obj_set_hidden(s_ov_timer_card[i], true);
        }
    }

    /* No timer at all: the heading and its divider disappear with the rack. */
    lv_obj_set_hidden(s_ov_timers_head, n == 0);
    lv_obj_set_hidden(s_ov_timers_div, n == 0);
}

static void refresh_recipes(void)
{
    es_recipe_t list[ES_RECIPE_MAX];
    const int   n = es_data_recipes_get(list, ES_RECIPE_MAX);
    for (int i = 0; i < ES_RECIPE_MAX; i++) {
        if (i < n) {
            lv_label_set_text(s_rc_title[i], list[i].title[0] ? list[i].title : "(sans titre)");
            lv_label_set_text(s_rc_summary[i], list[i].summary);
            lv_obj_set_hidden(s_rc_row[i], false);
        } else {
            lv_obj_set_hidden(s_rc_row[i], true);
        }
    }
    if (n > 0) {
        lv_obj_set_hidden(s_rc_empty, true);
    } else {
        lv_obj_set_hidden(s_rc_empty, false);
    }
}

static void refresh_shopping(void)
{
    es_shop_item_t list[ES_SHOP_MAX];
    const int      n = es_data_shopping_get(list, ES_SHOP_MAX);
    int todo = 0;
    for (int i = 0; i < ES_SHOP_MAX; i++) {
        if (i < n) {
            const bool taken = list[i].taken;
            if (!taken) {
                todo++;
            }
            lv_label_set_text(s_sh_name[i], list[i].name);
            lv_label_set_text(s_sh_qty[i], list[i].qty);
            lv_obj_set_style_text_color(s_sh_name[i],
                                        lv_color_hex(taken ? ES_COL_MUTED : ES_COL_TEXT), 0);
            lv_obj_set_style_bg_color(s_sh_dot[i],
                                      lv_color_hex(taken ? ES_COL_GOOD : ES_COL_ACCENT), 0);
            lv_obj_set_hidden(s_sh_row[i], false);
        } else {
            lv_obj_set_hidden(s_sh_row[i], true);
        }
    }
    if (n > 0) {
        char buf[32];
        snprintf(buf, sizeof(buf), "%d a acheter", todo);
        lv_label_set_text(s_sh_count, buf);
        lv_obj_set_hidden(s_sh_empty, true);
    } else {
        lv_label_set_text(s_sh_count, "");
        lv_obj_set_hidden(s_sh_empty, false);
    }
}

static void refresh_status(void)
{
    status_fact_t facts[ES_STATUS_ROWS];
    const int     n = collect_status(facts, ES_STATUS_ROWS);
    for (int i = 0; i < ES_STATUS_ROWS; i++) {
        lv_obj_t *row = lv_obj_get_parent(s_st_name[i]);
        if (i < n) {
            lv_label_set_text(s_st_name[i], facts[i].name);
            lv_label_set_text(s_st_value[i], facts[i].value);
            lv_obj_set_style_text_color(s_st_value[i], lv_color_hex(facts[i].colour), 0);
            lv_obj_set_hidden(row, false);
        } else {
            lv_obj_set_hidden(row, true);
        }
    }
}

static void refresh_nav(void)
{
    for (int page = 0; page < ES_PAGE_COUNT; page++) {
        for (int target = 0; target < ES_PAGE_COUNT; target++) {
            lv_obj_t *btn = s_nav[page * ES_PAGE_COUNT + target];
            if (btn != NULL) {
                lv_obj_set_style_bg_color(
                    btn, lv_color_hex(target == s_current ? ES_COL_ACCENT : ES_COL_SURFACE), 0);
            }
        }
    }
}

static void refresh_page(uint8_t index)
{
    switch (index) {
    case ES_PAGE_OVERVIEW: refresh_overview(); break;
    case ES_PAGE_RECIPES: refresh_recipes(); break;
    case ES_PAGE_SHOPPING: refresh_shopping(); break;
    case ES_PAGE_STATUS: refresh_status(); break;
    case ES_PAGE_DASHBOARD: refresh_dashboard(); break;
    default: break;
    }
}

/* ------------------------------------------------------------- build + tick */

static void build_all(lv_display_t *disp)
{
    s_scr[ES_PAGE_OVERVIEW] = build_shell(disp);
    build_overview(build_body(s_scr[ES_PAGE_OVERVIEW]));
    build_nav_bar(s_scr[ES_PAGE_OVERVIEW], ES_PAGE_OVERVIEW);

    s_scr[ES_PAGE_RECIPES] = build_shell(disp);
    build_recipes(build_body(s_scr[ES_PAGE_RECIPES]));
    build_nav_bar(s_scr[ES_PAGE_RECIPES], ES_PAGE_RECIPES);

    s_scr[ES_PAGE_SHOPPING] = build_shell(disp);
    build_shopping(build_body(s_scr[ES_PAGE_SHOPPING]));
    build_nav_bar(s_scr[ES_PAGE_SHOPPING], ES_PAGE_SHOPPING);

    s_scr[ES_PAGE_STATUS] = build_shell(disp);
    build_status(build_body(s_scr[ES_PAGE_STATUS]));
    build_nav_bar(s_scr[ES_PAGE_STATUS], ES_PAGE_STATUS);

    s_scr[ES_PAGE_DASHBOARD] = build_shell(disp);
    build_dashboard(build_body(s_scr[ES_PAGE_DASHBOARD]));
    build_nav_bar(s_scr[ES_PAGE_DASHBOARD], ES_PAGE_DASHBOARD);

    lv_display_set_default(disp);
    s_current = ES_PAGE_DASHBOARD;
    lv_screen_load(s_scr[s_current]);
    refresh_nav();
    ESP_LOGI(TAG, "pages built (%d)", ES_PAGE_COUNT);
}

static uint32_t es_now_ms(void)
{
    return (uint32_t)(esp_timer_get_time() / 1000);
}

void es_pages_tick(void)
{
    if (!s_built) {
        lv_display_t *disp = echo_ui_display(ECHO_SCREEN_MAIN);
        if (disp == NULL) {
            return;
        }
        build_all(disp);
        s_built = true;
        refresh_page(s_current);
        s_shown_rev = es_data_rev();
        s_beat_ms = es_now_ms();
        return;
    }

    const uint32_t rev = es_data_rev();
    const uint32_t now = es_now_ms();
    /* Two pages refresh on a 1 s heartbeat, because their values move without a
     * model revision: the status page (RAM, RSSI, uptime) and the overview while
     * a countdown runs. A push only carries the rack when it changes, so the
     * panel ages `remaining_ms` itself (see es_data_timers_get). */
    const bool beat = (now - s_beat_ms >= 1000u) &&
                      (s_current == ES_PAGE_STATUS ||
                       (s_current == ES_PAGE_OVERVIEW && es_data_timer_ticking()));
    if (rev != s_shown_rev || beat) {
        refresh_page(s_current);
        s_shown_rev = rev;
        if (beat) {
            s_beat_ms = now;
        }
    }
}

esp_err_t es_pages_show(uint8_t index)
{
    if (!s_built || index >= ES_PAGE_COUNT || s_scr[index] == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    lv_display_t *disp = echo_ui_display(ECHO_SCREEN_MAIN);
    if (disp != NULL) {
        lv_display_set_default(disp);
    }
    lv_screen_load(s_scr[index]);
    s_current = index;
    refresh_nav();
    refresh_page(index);
    s_shown_rev = es_data_rev();
    s_beat_ms = es_now_ms();
    ESP_LOGD(TAG, "page %u", (unsigned)index);
    return ESP_OK;
}

uint8_t es_pages_current(void)
{
    return s_current;
}

bool es_pages_main_active(void)
{
    if (!s_built) {
        return false;
    }
    lv_display_t *disp = echo_ui_display(ECHO_SCREEN_MAIN);
    if (disp == NULL) {
        return false;
    }
    lv_obj_t *active = lv_display_get_screen_active(disp);
    for (int i = 0; i < ES_PAGE_COUNT; i++) {
        if (s_scr[i] != NULL && s_scr[i] == active) {
            return true;
        }
    }
    return false;
}






