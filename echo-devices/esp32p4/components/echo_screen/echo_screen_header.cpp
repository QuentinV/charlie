/*
 * Sticky header of the 10.1" panel: clock, Charlie's state, last answer.
 *
 * Why the display's top layer and not a widget on the page: es_render_page()
 * builds every bundle page as its own LVGL screen, and echo_ui/echo_status swap
 * in screens of their own (waiting for Charlie, OTA, the power overlay). A band
 * living on a page would vanish at the next swap; lv_display_get_layer_top()
 * sits above every screen, survives lv_screen_load() and is not clickable, so a
 * tap in the band still reaches the page underneath — the band's height is
 * reserved by es_render_page() so no page content sits under it.
 *
 * The band shows itself only while a bundle page owns the 10.1" panel. Any other
 * screen means the firmware is saying something important (no UI yet, updating,
 * shutting down) and the header would only get in the way; the 3.5" panel never
 * gets one.
 *
 * Where the three values come from — all of them through the variable store, so
 * nothing here reaches into echo_voice's or echo_ha's internals and a bundle can
 * bind the very same paths:
 *
 *   clock   core.time.hhmm       echo_screen_vars.cpp, re-read every tick (SNTP)
 *   answer  core.charlie.answer  the server's `feedback` text, ECHO_EVT_HA_TEXT
 *   status  core.charlie.status  echo_ha_is_connected() + echo_voice_state()
 *
 * Threading: the event handler (event loop task) only writes a small buffer
 * under a portMUX; every LVGL call happens in es_header_tick(), which the
 * service hook runs on the UI task under the LVGL lock.
 */

#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "sdkconfig.h"

#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"

#include "echo_audio.h"
#include "echo_events.h"
#include "echo_ha.h"
#include "echo_screen_internal.h"
#include "echo_ui.h"
#include "echo_voice.h"

static const char *TAG = "es_header";

#if defined(CONFIG_ECHO_SCREEN_HEADER_ENABLED)

LV_FONT_DECLARE(echo_font_16);
LV_FONT_DECLARE(echo_font_20);
LV_FONT_DECLARE(echo_font_28);

/* ---------------------------------------------------------------- geometry */

/* 56 px holds a 28 px clock with air above and below; the 10.1" panel is 1280 px
 * tall, so the band costs a twentieth of it. */
#define HEADER_H_PX       CONFIG_ECHO_SCREEN_HEADER_HEIGHT
#define HEADER_PAD_X      16
#define HEADER_ANSWER_PAD 8  /* keeps the answer off the clock and the state */
#define HEADER_DOT_PX     10
#define HEADER_DOT_GAP    8

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
/* Volume stepper, sitting just right of the clock. The band itself is not
 * clickable, so only these two buttons take a tap; a touch anywhere else in the
 * band still passes through to the page. */
#define HEADER_VOL_GAP        48  /* air between the clock and the stepper     */
#define HEADER_VOL_BTN        34  /* square - / + buttons                      */
#define HEADER_VOL_BTN_RADIUS 8
#define HEADER_VOL_VALUE_W    44  /* wide enough for "100"                     */
#define HEADER_VOL_STEP       CONFIG_ECHO_SCREEN_HEADER_VOLUME_STEP
/* LVGL descends to a child only while the point is inside its parent's coords
 * (lv_indev.c: lv_indev_search_obj) and takes the child only while the point is
 * inside its click area (lv_obj_pos.c: lv_obj_get_click_area = coords grown by
 * ext_click_pad). A 34 px chip centred in the 56 px band leaves an 11 px dead
 * strip above and below it, and the stepper's own container was only as tall as
 * the chip, so a tap on the band's edge reached neither. The container now spans
 * the band and each chip's click area is grown by this much: the dead strip plus
 * a pixel of slop. */
#define HEADER_VOL_HIT        ((HEADER_H_PX - HEADER_VOL_BTN) / 2 + 1)
#endif

/* A glance surface, not a transcript: the answer is cleared after this long. */
#define HEADER_ANSWER_MS  CONFIG_ECHO_SCREEN_HEADER_ANSWER_MS

/*
 * Colours the bundle theme does not answer for. theme.bg / text / muted / accent
 * cover the neutral states; "the link to Charlie is down" and "waiting for the
 * reply" need a red and an amber, which the theme has no token for. The neutral
 * fallbacks match echo_ui's own palette so a bundle with no theme still looks
 * like this firmware.
 */
#define HEADER_COL_BG     0x0E1216
#define HEADER_COL_TEXT   0xF3F5F8
#define HEADER_COL_MUTED  0x93A0B0
#define HEADER_COL_ACCENT 0x4FC3F7
#define HEADER_COL_BAD    0xE5534B
#define HEADER_COL_WARN   0xE0A33E

/* ------------------------------------------------------------------ states */

/*
 * One row of the state table: the French word on the panel and the colour of the
 * dot next to it. Unaccented like every other label this firmware owns (see the
 * day/month tables in echo_screen_vars.cpp): the fonts carry Latin-1 and the
 * bundle compiler caps text at it, so keeping the header to ASCII makes the two
 * sources look alike.
 *
 * The enum is the *displayed* state, finer than echo_voice_state_t because
 * "listening" and "answering" share a colour but not a word.
 */
typedef enum {
    HEADER_LEVEL_OFF = 0, /* no link to Charlie                 */
    HEADER_LEVEL_IDLE,    /* link up, waiting for the wake word */
    HEADER_LEVEL_LISTEN,  /* recording the question             */
    HEADER_LEVEL_THINK,   /* question sent, no reply yet        */
    HEADER_LEVEL_SPEAK,   /* the reply is playing               */
} header_level_t;

static const char *const HEADER_WORDS[] = {
    "Hors ligne",    /* HEADER_LEVEL_OFF    */
    "Inactif",       /* HEADER_LEVEL_IDLE   */
    "A l'ecoute",    /* HEADER_LEVEL_LISTEN */
    "Un instant...", /* HEADER_LEVEL_THINK  */
    "Reponse",       /* HEADER_LEVEL_SPEAK  */
};

/* ------------------------------------------------------------- module state */

static struct {
    bool ready;   /* variables registered + text subscribed */
    bool visible; /* band currently shown                  */

    lv_obj_t *box;
    lv_obj_t *clock;
    lv_obj_t *answer;
    lv_obj_t *dot;
    lv_obj_t *status;

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    lv_obj_t *vol_box;
    lv_obj_t *vol_minus;
    lv_obj_t *vol_label;
    lv_obj_t *vol_plus;
    int       vol_shown;   /* value the label currently shows, or -1 */
#endif

    /* What the labels currently say: a label write invalidates its area, so the
     * tick only writes on a real change (the clock changes once a minute). */
    char    clock_text[16];
    char    answer_text[ES_HEADER_TEXT_MAX + 1];
    uint8_t level;

    /* Theme the colours were taken from. A bundle swap replaces the tree, so the
     * rev is compared too: the allocator can hand the new bundle the address the
     * old one had. */
    const void *theme;
    uint32_t    theme_rev;

    lv_color_t col_accent;
    lv_color_t col_muted;
} s_header;

/* The last answer, written by the event handler and read by the getter. */
static portMUX_TYPE s_answer_lock = portMUX_INITIALIZER_UNLOCKED;
static char         s_answer[ES_HEADER_TEXT_MAX + 1];
static int64_t      s_answer_at_us;

/* -------------------------------------------------------------- the answer */

/* One line, at most ES_HEADER_TEXT_MAX characters, "..." when cut. Runs on the
 * event loop task, so it must not touch LVGL — it only fills a buffer. */
static void header_clip(const char *in, char *out, size_t size)
{
    if (out == NULL || size < 6) {
        if (out != NULL && size > 0) {
            out[0] = '\0';
        }
        return;
    }
    const size_t budget = size - 4; /* three dots + the NUL */
    size_t       n = 0;
    bool         gap = false;
    bool         truncated = false;

    for (const char *p = in; *p != '\0'; p++) {
        const char c = *p;
        /* The server's feedback can carry newlines and runs of spaces; the band
         * is one line, so every run collapses to a single space. */
        if ((unsigned char)c <= ' ') {
            gap = n > 0;
            continue;
        }
        if (n >= budget) {
            truncated = true;
            break;
        }
        if (gap) {
            out[n++] = ' ';
            gap = false;
        }
        out[n++] = c;
    }
    if (n > 0 && truncated) {
        memcpy(out + n, "...", 4);
    } else {
        out[n] = '\0';
    }
}

/* `core.charlie.answer` — the last text Charlie pushed, or "" once it expired. */
static esp_err_t header_answer_get(char *out, size_t size, void *ctx)
{
    (void)ctx;
    if (out == NULL || size == 0) {
        return ESP_ERR_INVALID_ARG;
    }
    out[0] = '\0';
    portENTER_CRITICAL(&s_answer_lock);
    const int64_t age_us = esp_timer_get_time() - s_answer_at_us;
    if (s_answer_at_us != 0 && age_us < (int64_t)HEADER_ANSWER_MS * 1000) {
        strncpy(out, s_answer, size - 1);
        out[size - 1] = '\0';
    }
    portEXIT_CRITICAL(&s_answer_lock);
    return ESP_OK;
}

/* -------------------------------------------------------------- the status */

/* Displayed state for the current voice/HA state. One mapping, used by both the
 * getter and the tick, so the word and the dot can never disagree. */
static header_level_t header_level_now(void)
{
    if (!echo_ha_is_connected()) {
        return HEADER_LEVEL_OFF;
    }
    switch (echo_voice_state()) {
    case ECHO_VOICE_STATE_LISTENING:
    case ECHO_VOICE_STATE_FOLLOWUP:
        return HEADER_LEVEL_LISTEN;
    case ECHO_VOICE_STATE_PROCESSING:
        return HEADER_LEVEL_THINK;
    case ECHO_VOICE_STATE_SPEAKING:
        return HEADER_LEVEL_SPEAK;
    case ECHO_VOICE_STATE_IDLE:
    default:
        return HEADER_LEVEL_IDLE;
    }
}

/* `core.charlie.status` — the same word the band shows. */
static esp_err_t header_status_get(char *out, size_t size, void *ctx)
{
    (void)ctx;
    if (out == NULL || size == 0) {
        return ESP_ERR_INVALID_ARG;
    }
    snprintf(out, size, "%s", HEADER_WORDS[header_level_now()]);
    return ESP_OK;
}

/* ECHO_EVT_HA_TEXT: the text Charlie also speaks. Screen 0 is the feedback
 * display; the server's other screens are its own business. */
static void header_text_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)id;
    const echo_ha_text_t *text = (const echo_ha_text_t *)data;
    if (text == NULL || text->screen != 0) {
        return;
    }
    char clipped[ES_HEADER_TEXT_MAX + 1];
    header_clip(text->text, clipped, sizeof(clipped));
    if (clipped[0] == '\0') {
        return;
    }
    portENTER_CRITICAL(&s_answer_lock);
    strncpy(s_answer, clipped, sizeof(s_answer) - 1);
    s_answer[sizeof(s_answer) - 1] = '\0';
    s_answer_at_us = esp_timer_get_time();
    portEXIT_CRITICAL(&s_answer_lock);
    ESP_LOGI(TAG, "answer: %s", clipped);
}

/* ---------------------------------------------------------- the band build */

static lv_color_t header_color(const es_paint_t *p, uint32_t fallback)
{
    if (p != NULL && p->set) {
        return lv_color_make(p->r, p->g, p->b);
    }
    return lv_color_hex(fallback);
}

/* Apply the bundle's theme. Sets the colours of the three labels and of the dot;
 * the dot's colour itself follows the state and is set in the tick. */
static void header_apply_theme(es_bundle_t *b)
{
    const lv_color_t bg     = header_color(b != NULL ? &b->theme_bg : NULL, HEADER_COL_BG);
    const lv_color_t text   = header_color(b != NULL ? &b->theme_text : NULL, HEADER_COL_TEXT);
    const lv_color_t muted  = header_color(b != NULL ? &b->theme_muted : NULL, HEADER_COL_MUTED);
    const lv_color_t accent = header_color(b != NULL ? &b->theme_accent : NULL, HEADER_COL_ACCENT);

    lv_obj_set_style_bg_color(s_header.box, bg, 0);
    lv_obj_set_style_text_color(s_header.clock, text, 0);
    lv_obj_set_style_text_color(s_header.answer, text, 0);
    lv_obj_set_style_text_color(s_header.status, muted, 0);
    lv_obj_set_style_bg_color(s_header.dot, accent, 0);

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    if (s_header.vol_minus != NULL) {
        /* The -/+ chips take the accent; their glyph is drawn in the band's own
         * colour so it stays readable against the chip. */
        lv_obj_set_style_bg_color(s_header.vol_minus, accent, 0);
        lv_obj_set_style_bg_color(s_header.vol_plus, accent, 0);
        lv_obj_set_style_text_color(s_header.vol_label, text, 0);
        lv_obj_t *lm = lv_obj_get_child(s_header.vol_minus, 0);
        lv_obj_t *lp = lv_obj_get_child(s_header.vol_plus, 0);
        if (lm != NULL) {
            lv_obj_set_style_text_color(lm, bg, 0);
        }
        if (lp != NULL) {
            lv_obj_set_style_text_color(lp, bg, 0);
        }
    }
#endif

    /* Remember the two shades the tick cannot take from the bundle each time:
     * the muted dot needs no shift, and no token carries an accent dim. */
    s_header.col_accent = accent;
    s_header.col_muted  = muted;
}

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
/* Refresh the value label from the audio layer, so the label follows a change
 * made from anywhere. Called from the tick and from the button callbacks. */
static void header_vol_update(void)
{
    if (s_header.vol_label == NULL) {
        return;
    }
    const int v = echo_audio_get_volume();
    if (v == s_header.vol_shown) {
        return;
    }
    s_header.vol_shown = v;
    lv_label_set_text_fmt(s_header.vol_label, "%d", v);
}

/* A - / + tap: move the volume one step (clamped) and let echo_audio apply and
 * store it. The band is a glance surface, so the number is the whole feedback. */
static void header_vol_cb(lv_event_t *e)
{
    const int delta = (int)(intptr_t)lv_event_get_user_data(e);
    int v = echo_audio_get_volume() + delta * HEADER_VOL_STEP;
    if (v < 0) {
        v = 0;
    } else if (v > 100) {
        v = 100;
    }
    (void)echo_audio_set_volume(v);
    header_vol_update();
    ESP_LOGI(TAG, "volume %d", v);
}
#endif /* CONFIG_ECHO_SCREEN_HEADER_VOLUME */

/* Build the band once. Called from the tick, so every LVGL call is on the UI
 * task; flush the default display first because render leaves it wherever the
 * last page build put it. */
static void header_build(void)
{
    lv_display_t *disp = echo_ui_display(ECHO_SCREEN_MAIN);
    if (disp == NULL) {
        return;
    }
    lv_display_t *prev = lv_display_get_default();
    lv_display_set_default(disp);

    lv_obj_t *layer = lv_display_get_layer_top(disp);
    lv_obj_t *box = lv_obj_create(layer);
    if (box == NULL) {
        if (prev != NULL) {
            lv_display_set_default(prev);
        }
        return;
    }
    /* The band is the top layer's only child and must not eat the touch: it is
     * an indicator, not a button. (The dedicated flag setters, not the deprecated
     * lv_obj_add_flag/lv_obj_clear_flag, so this file compiles warning-free.) */
    lv_obj_remove_style_all(box);
    lv_obj_set_scrollable(box, false);
    lv_obj_set_clickable(box, false);
    /* Opaque on purpose: the page underneath scrolls under the band and must not
     * show through it. header_apply_theme() supplies the colour. */
    lv_obj_set_style_bg_opa(box, LV_OPA_COVER, 0);
    lv_obj_set_size(box, lv_display_get_horizontal_resolution(disp), HEADER_H_PX);
    lv_obj_align(box, LV_ALIGN_TOP_MID, 0, 0);
    lv_obj_set_flex_flow(box, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(box, LV_FLEX_ALIGN_SPACE_BETWEEN, LV_FLEX_ALIGN_CENTER,
                          LV_FLEX_ALIGN_CENTER);
    lv_obj_set_style_pad_left(box, HEADER_PAD_X, 0);
    lv_obj_set_style_pad_right(box, HEADER_PAD_X, 0);
    lv_obj_set_style_pad_column(box, 0, 0);

    lv_obj_t *clock = lv_label_create(box);
    lv_obj_set_style_text_font(clock, &echo_font_28, 0);
    lv_label_set_text(clock, "");

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    /* Volume stepper: right of the clock, offset by a margin so it reads as its
     * own control rather than part of the time. The band is not clickable, so
     * only these two buttons take a tap; the rest of the band still passes the
     * touch through to the page. */
    lv_obj_t *vol = lv_obj_create(box);
    lv_obj_remove_style_all(vol);
    lv_obj_set_scrollable(vol, false);
    lv_obj_set_clickable(vol, false);
    /* Full band height: the pointer hit test only reaches the chips through this
     * container, so it has to cover every pixel a chip can be tapped at. It stays
     * non-clickable, so the band between the chips still passes the touch on. */
    lv_obj_set_size(vol, LV_SIZE_CONTENT, HEADER_H_PX);
    lv_obj_set_flex_flow(vol, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(vol, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER,
                          LV_FLEX_ALIGN_CENTER);
    lv_obj_set_style_pad_left(vol, HEADER_VOL_GAP, 0);
    lv_obj_set_style_pad_column(vol, 6, 0);

    lv_obj_t *minus = lv_button_create(vol);
    lv_obj_set_size(minus, HEADER_VOL_BTN, HEADER_VOL_BTN);
    lv_obj_set_style_radius(minus, HEADER_VOL_BTN_RADIUS, 0);
    lv_obj_set_style_shadow_width(minus, 0, 0);
    lv_obj_t *minus_l = lv_label_create(minus);
    lv_obj_set_style_text_font(minus_l, &echo_font_20, 0);
    lv_label_set_text(minus_l, "-");
    lv_obj_center(minus_l);
    lv_obj_add_event_cb(minus, header_vol_cb, LV_EVENT_CLICKED, (void *)(intptr_t)-1);
    lv_obj_set_ext_click_area(minus, HEADER_VOL_HIT);

    lv_obj_t *vol_value = lv_label_create(vol);
    lv_obj_set_style_text_font(vol_value, &echo_font_20, 0);
    lv_obj_set_width(vol_value, HEADER_VOL_VALUE_W);
    lv_obj_set_style_text_align(vol_value, LV_TEXT_ALIGN_CENTER, 0);
    lv_label_set_text(vol_value, "");

    lv_obj_t *plus = lv_button_create(vol);
    lv_obj_set_size(plus, HEADER_VOL_BTN, HEADER_VOL_BTN);
    lv_obj_set_style_radius(plus, HEADER_VOL_BTN_RADIUS, 0);
    lv_obj_set_style_shadow_width(plus, 0, 0);
    lv_obj_t *plus_l = lv_label_create(plus);
    lv_obj_set_style_text_font(plus_l, &echo_font_20, 0);
    lv_label_set_text(plus_l, "+");
    lv_obj_center(plus_l);
    lv_obj_add_event_cb(plus, header_vol_cb, LV_EVENT_CLICKED, (void *)(intptr_t)1);
    lv_obj_set_ext_click_area(plus, HEADER_VOL_HIT);
#endif

    /* The answer is the only growing item: the clock and the state keep the
     * corners, and the middle is what a glance lands on. */
    lv_obj_t *answer = lv_label_create(box);
    lv_obj_set_style_text_font(answer, &echo_font_20, 0);
    lv_label_set_long_mode(answer, LV_LABEL_LONG_MODE_CLIP);
    lv_obj_set_style_text_align(answer, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_style_pad_hor(answer, HEADER_ANSWER_PAD, 0);
    lv_obj_set_style_flex_grow(answer, 1, 0);
    lv_label_set_text(answer, "");

    lv_obj_t *row = lv_obj_create(box);
    lv_obj_remove_style_all(row);
    lv_obj_set_scrollable(row, false);
    lv_obj_set_clickable(row, false);
    lv_obj_set_size(row, LV_SIZE_CONTENT, LV_SIZE_CONTENT);
    lv_obj_set_flex_flow(row, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(row, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER,
                          LV_FLEX_ALIGN_CENTER);
    lv_obj_set_style_pad_column(row, HEADER_DOT_GAP, 0);

    lv_obj_t *dot = lv_obj_create(row);
    lv_obj_remove_style_all(dot);
    lv_obj_set_scrollable(dot, false);
    lv_obj_set_clickable(dot, false);
    lv_obj_set_size(dot, HEADER_DOT_PX, HEADER_DOT_PX);
    lv_obj_set_style_radius(dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_opa(dot, LV_OPA_COVER, 0);

    lv_obj_t *status = lv_label_create(row);
    lv_obj_set_style_text_font(status, &echo_font_16, 0);
    lv_label_set_text(status, "");

    s_header.box    = box;
    s_header.clock  = clock;
    s_header.answer = answer;
    s_header.dot    = dot;
    s_header.status = status;
#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    s_header.vol_box   = vol;
    s_header.vol_minus = minus;
    s_header.vol_label = vol_value;
    s_header.vol_plus  = plus;
    s_header.vol_shown = -1; /* force the first label write */
#endif
    s_header.clock_text[0]  = '\0';
    s_header.answer_text[0] = '\0';
    s_header.level = 0xFF; /* force the first write */

    header_apply_theme(es_bundle());
    s_header.theme = es_bundle();
    s_header.theme_rev = es_bundle() != NULL ? es_bundle()->rev : 0;
#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    header_vol_update();
#endif

    if (prev != NULL) {
        lv_display_set_default(prev);
    }

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    /* One-shot: the stepper's geometry is what the pointer hit test walks, so it
     * belongs in the boot log. A chip that is not where the band thinks it is is
     * the first suspect when a tap misses. */
    lv_obj_update_layout(box);
    lv_area_t area;
    lv_obj_get_coords(minus, &area);
    int32_t minus_x1 = area.x1, minus_x2 = area.x2;
    lv_obj_get_coords(plus, &area);
    ESP_LOGI(TAG, "volume chips: - x %d..%d, + x %d..%d, y %d..%d",
             (int)minus_x1, (int)minus_x2, (int)area.x1, (int)area.x2,
             (int)area.y1, (int)area.y2);
#endif

    ESP_LOGI(TAG, "band ready (%d px, answer %d ms)", HEADER_H_PX, HEADER_ANSWER_MS);
}

/* ------------------------------------------------------- the band refresh */

/* Does a bundle page own the 10.1" panel right now? The header hides itself when
 * the answer is no: OTA, the waiting and status screens and the power overlay all
 * load screens of their own, and the band would cover their top. */
static bool bundle_page_active(void)
{
    es_bundle_t  *b = es_bundle();
    lv_display_t *disp = echo_ui_display(ECHO_SCREEN_MAIN);
    if (b == NULL || disp == NULL) {
        return false;
    }
    lv_obj_t *active = lv_display_get_screen_active(disp);
    if (active == NULL) {
        return false;
    }
    for (uint16_t i = 0; i < b->page_count; i++) {
        if (b->pages[i].built[0] && b->pages[i].screen[0] == active) {
            return true;
        }
    }
    return false;
}

/* The dot is red when the link is down, amber while waiting for the reply, a
 * muted grey when nothing is happening and the accent whenever Charlie is
 * listening or talking. */
static lv_color_t header_level_color(header_level_t level)
{
    switch (level) {
    case HEADER_LEVEL_OFF:
        return lv_color_hex(HEADER_COL_BAD);
    case HEADER_LEVEL_THINK:
        return lv_color_hex(HEADER_COL_WARN);
    case HEADER_LEVEL_LISTEN:
    case HEADER_LEVEL_SPEAK:
        return s_header.col_accent;
    case HEADER_LEVEL_IDLE:
    default:
        return s_header.col_muted;
    }
}

/* The clock is a plain HH:MM, so the label is only rewritten when the minute
 * rolls over — a label write invalidates the band's area. */
static void header_set_clock(void)
{
    const char *value = echo_screen_var_get(ES_HEADER_VAR_CLOCK);
    if (value == NULL) {
        value = "";
    }
    if (strcmp(value, s_header.clock_text) == 0) {
        return;
    }
    strncpy(s_header.clock_text, value, sizeof(s_header.clock_text) - 1);
    s_header.clock_text[sizeof(s_header.clock_text) - 1] = '\0';
    lv_label_set_text(s_header.clock, s_header.clock_text);
}

/* The answer expires on its own (the getter goes empty), so this is also where
 * the middle of the band clears again. */
static void header_set_answer(void)
{
    const char *value = echo_screen_var_get(ES_HEADER_VAR_ANSWER);
    if (value == NULL) {
        value = "";
    }
    if (strcmp(value, s_header.answer_text) == 0) {
        return;
    }
    strncpy(s_header.answer_text, value, sizeof(s_header.answer_text) - 1);
    s_header.answer_text[sizeof(s_header.answer_text) - 1] = '\0';
    lv_label_set_text(s_header.answer, s_header.answer_text);
}

static void header_set_status(void)
{
    const uint8_t level = (uint8_t)header_level_now();
    if (level == s_header.level) {
        return;
    }
    s_header.level = level;
    lv_label_set_text(s_header.status, HEADER_WORDS[level]);
    lv_obj_set_style_bg_color(s_header.dot, header_level_color((header_level_t)level), 0);
}

/* --------------------------------------------------------------- public API */

void es_header_tick(void)
{
    if (!s_header.ready) {
        return;
    }
    if (!bundle_page_active()) {
        /* Not a bundle page on the 10.1" panel: hide the band so the firmware's
         * own screens keep their top, and stay hidden until one is shown. */
        if (s_header.visible) {
            s_header.visible = false;
            if (s_header.box != NULL) {
                lv_obj_set_hidden(s_header.box, true);
            }
        }
        return;
    }
    if (s_header.box == NULL) {
        header_build();
        if (s_header.box == NULL) {
            return;
        }
    }
    if (!s_header.visible) {
        s_header.visible = true;
        lv_obj_set_hidden(s_header.box, false);
    }
    /* A new bundle means new colours: re-apply the theme and force the state text
     * so the dot picks up the new muted/accent shade. */
    es_bundle_t *b = es_bundle();
    if (b != s_header.theme || (b != NULL && b->rev != s_header.theme_rev)) {
        header_apply_theme(b);
        s_header.theme     = b;
        s_header.theme_rev = b != NULL ? b->rev : 0;
        s_header.level     = 0xFF;
    }
    header_set_clock();
    header_set_answer();
    header_set_status();
#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    header_vol_update();
#endif
}

int32_t es_header_reserve_px(void)
{
    return HEADER_H_PX;
}

esp_err_t es_header_init(void)
{
    if (s_header.ready) {
        return ESP_OK;
    }
    esp_err_t err = echo_screen_var_register(ES_HEADER_VAR_STATUS, header_status_get, NULL);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "status variable refused: %s", esp_err_to_name(err));
        return err;
    }
    err = echo_screen_var_register(ES_HEADER_VAR_ANSWER, header_answer_get, NULL);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "answer variable refused: %s", esp_err_to_name(err));
        return err;
    }
    err = echo_event_bus_subscribe(ECHO_EVT_HA_TEXT, header_text_handler, NULL);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "answer subscription refused: %s", esp_err_to_name(err));
    }
    s_header.ready = true;
    ESP_LOGI(TAG, "header ready (%d px, answer %d ms)", HEADER_H_PX, HEADER_ANSWER_MS);
    return ESP_OK;
}

#else /* !CONFIG_ECHO_SCREEN_HEADER_ENABLED */

void es_header_tick(void) {}

int32_t es_header_reserve_px(void)
{
    return 0;
}

esp_err_t es_header_init(void)
{
    return ESP_OK;
}

#endif /* CONFIG_ECHO_SCREEN_HEADER_ENABLED */