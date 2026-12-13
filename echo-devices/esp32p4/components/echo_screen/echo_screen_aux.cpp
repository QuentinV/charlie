/*
 * The 3.5" panel (aux): a two-state view, no touch.
 *
 *   idle            the time (56 px) and date, centred — it is the kitchen clock
 *   recipe active   the ingredients of the dish being cooked
 *
 * There is no gesture on this panel (no touch controller); it simply follows the
 * same model the 10.1" pages read, and swaps its two sub-views when a cooking
 * session appears or ends. All LVGL calls run on the UI task via es_aux_tick().
 */

#include <stdio.h>
#include <string.h>
#include <time.h>

#include "esp_log.h"
#include "freertos/FreeRTOS.h"

#include "echo_screen_internal.h"
#include "echo_ui.h"

static const char *TAG = "es_aux";

LV_FONT_DECLARE(echo_font_16);
LV_FONT_DECLARE(echo_font_20);
LV_FONT_DECLARE(echo_font_24);
LV_FONT_DECLARE(echo_font_56);

static bool      s_built;
static lv_obj_t *s_idle_box;
static lv_obj_t *s_idle_clock;
static lv_obj_t *s_idle_date;
static lv_obj_t *s_ing_box;
static lv_obj_t *s_ing_progress;
static lv_obj_t *s_ing_lines[ES_ING_MAX];
static lv_obj_t *s_ing_empty;
static uint32_t  s_shown_rev = 0xFFFFFFFFu;
static bool      s_showing_ing;
static char      s_clock_cache[16];

/* French day/month names, unaccented (the fonts carry Latin-1, the UI uses
 * ASCII like the rest of the firmware). */
static const char *const DAY_NAMES[7] = {
    "dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi",
};
static const char *const MONTH_NAMES[12] = {
    "janvier", "fevrier",  "mars",      "avril",   "mai",      "juin",
    "juillet", "aout",     "septembre", "octobre", "novembre", "decembre",
};

static lv_obj_t *aux_label(lv_obj_t *parent, const lv_font_t *font, uint32_t colour)
{
    lv_obj_t *label = lv_label_create(parent);
    lv_label_set_text(label, "");
    lv_obj_set_style_text_font(label, font, 0);
    lv_obj_set_style_text_color(label, lv_color_hex(colour), 0);
    lv_obj_set_style_text_align(label, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_width(label, LV_PCT(100));
    return label;
}

static void build(lv_display_t *disp)
{
    lv_display_set_default(disp);
    lv_obj_t *scr = lv_obj_create(NULL);
    lv_obj_remove_style_all(scr);
    lv_obj_set_style_bg_color(scr, lv_color_hex(ES_COL_BG), 0);
    lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);
    lv_obj_set_style_pad_all(scr, 14, 0);
    lv_obj_set_scrollable(scr, false);

    /* Idle: the kitchen clock. */
    lv_obj_t *idle = lv_obj_create(scr);
    lv_obj_remove_style_all(idle);
    lv_obj_set_layout(idle, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(idle, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(idle, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    lv_obj_set_size(idle, LV_PCT(100), LV_PCT(100));
    lv_obj_align(idle, LV_ALIGN_TOP_LEFT, 0, 0);
    lv_obj_set_style_pad_row(idle, 6, 0);
    lv_obj_set_scrollable(idle, false);
    s_idle_clock = aux_label(idle, &echo_font_56, ES_COL_TEXT);
    s_idle_date = aux_label(idle, &echo_font_16, ES_COL_MUTED);
    s_idle_box = idle;

    /* Cooking: the ingredients. */
    lv_obj_t *ing = lv_obj_create(scr);
    lv_obj_remove_style_all(ing);
    lv_obj_set_layout(ing, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(ing, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(ing, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START);
    lv_obj_set_size(ing, LV_PCT(100), LV_PCT(100));
    lv_obj_align(ing, LV_ALIGN_TOP_LEFT, 0, 0);
    lv_obj_set_style_pad_row(ing, 6, 0);
    lv_obj_set_scrollable(ing, false);

    lv_obj_t *heading = lv_label_create(ing);
    lv_label_set_text(heading, "Ingredients");
    lv_obj_set_style_text_font(heading, &echo_font_20, 0);
    lv_obj_set_style_text_color(heading, lv_color_hex(ES_COL_TEXT), 0);
    s_ing_progress = lv_label_create(ing);
    lv_obj_set_style_text_font(s_ing_progress, &echo_font_16, 0);
    lv_obj_set_style_text_color(s_ing_progress, lv_color_hex(ES_COL_MUTED), 0);

    lv_obj_t *list = lv_obj_create(ing);
    lv_obj_remove_style_all(list);
    lv_obj_set_layout(list, LV_LAYOUT_FLEX);
    lv_obj_set_flex_flow(list, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(list, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START);
    lv_obj_set_width(list, LV_PCT(100));
    lv_obj_set_style_flex_grow(list, 1, 0);
    lv_obj_set_style_pad_row(list, 4, 0);
    lv_obj_set_scroll_dir(list, LV_DIR_VER);

    /* The ingredient lines are 1.5x the old 16 px (24 px) so they read from a
     * step back in the kitchen; the list scrolls when they overrun the panel. */
    for (int i = 0; i < ES_ING_MAX; i++) {
        lv_obj_t *line = lv_label_create(list);
        lv_label_set_text(line, "");
        lv_obj_set_style_text_font(line, &echo_font_24, 0);
        lv_obj_set_style_text_color(line, lv_color_hex(ES_COL_TEXT), 0);
        lv_obj_set_width(line, LV_PCT(100));
        lv_label_set_long_mode(line, LV_LABEL_LONG_MODE_WRAP);
        s_ing_lines[i] = line;
    }
    s_ing_empty = lv_label_create(list);
    lv_label_set_text(s_ing_empty, "Aucun ingredient.");
    lv_obj_set_style_text_font(s_ing_empty, &echo_font_24, 0);
    lv_obj_set_style_text_color(s_ing_empty, lv_color_hex(ES_COL_MUTED), 0);
    lv_obj_set_width(s_ing_empty, LV_PCT(100));

    s_ing_box = ing;
    lv_obj_set_hidden(ing, true);
    s_showing_ing = false;

    lv_screen_load(scr);
    ESP_LOGI(TAG, "aux view built");
}

/* --------------------------------------------------------------- refresh */

static void update_clock(void)
{
    char      hhmm[16] = "";
    char      date[40] = "";
    time_t    now = time(NULL);
    struct tm tm_now;
    if (now >= 1600000000 && localtime_r(&now, &tm_now) != NULL) {
        snprintf(hhmm, sizeof(hhmm), "%02d:%02d", tm_now.tm_hour, tm_now.tm_min);
        int wday = (tm_now.tm_wday >= 0 && tm_now.tm_wday < 7) ? tm_now.tm_wday : 0;
        int mon = (tm_now.tm_mon >= 0 && tm_now.tm_mon < 12) ? tm_now.tm_mon : 0;
        snprintf(date, sizeof(date), "%s %d %s", DAY_NAMES[wday], tm_now.tm_mday,
                 MONTH_NAMES[mon]);
    }
    if (strcmp(hhmm, s_clock_cache) == 0) {
        return;
    }
    strncpy(s_clock_cache, hhmm, sizeof(s_clock_cache) - 1);
    s_clock_cache[sizeof(s_clock_cache) - 1] = '\0';
    lv_label_set_text(s_idle_clock, s_clock_cache);
    lv_label_set_text(s_idle_date, date);
}

static void update_view(void)
{
    es_active_t a;
    /* A finished dish shows its recap on the 10.1" panel; this one has nothing to
     * add, so it goes back to being the kitchen clock. */
    const bool  active = es_data_active_get(&a) && a.active;

    if (active) {
        char prog[24];
        snprintf(prog, sizeof(prog), "%d/%d", a.step_index + 1, a.step_count);
        lv_label_set_text(s_ing_progress, prog);
        for (int i = 0; i < ES_ING_MAX; i++) {
            if (i < a.ingredient_count) {
                lv_label_set_text(s_ing_lines[i], a.ingredients[i]);
                lv_obj_set_hidden(s_ing_lines[i], false);
            } else {
                lv_obj_set_hidden(s_ing_lines[i], true);
            }
        }
        if (a.ingredient_count > 0) {
            lv_obj_set_hidden(s_ing_empty, true);
        } else {
            lv_obj_set_hidden(s_ing_empty, false);
        }
        if (!s_showing_ing) {
            s_showing_ing = true;
            lv_obj_set_hidden(s_idle_box, true);
            lv_obj_set_hidden(s_ing_box, false);
        }
    } else if (s_showing_ing) {
        s_showing_ing = false;
        lv_obj_set_hidden(s_ing_box, true);
        lv_obj_set_hidden(s_idle_box, false);
    }
}

void es_aux_tick(void)
{
    if (!s_built) {
        lv_display_t *disp = echo_ui_display(ECHO_SCREEN_AUX);
        if (disp == NULL) {
            return; /* the 3.5" panel is not present */
        }
        build(disp);
        s_built = true;
        update_clock();
        update_view();
        s_shown_rev = es_data_rev();
        return;
    }

    /* The clock may roll over without a model change. */
    update_clock();
    const uint32_t rev = es_data_rev();
    if (rev != s_shown_rev) {
        s_shown_rev = rev;
        update_view();
    }
}

