/*
 * Sticky header of the 10.1" panel: clock, Charlie's state, last answer, volume.
 *
 * It is built on the display's top layer, not inside a page, so it survives
 * every page swap. The band is not clickable (except the volume stepper), so a
 * tap inside it still reaches the page underneath; each page reserves the band's
 * height as top padding (es_header_reserve_px()), so no page content sits under
 * it. It hides itself whenever the 10.1" panel is not showing one of the
 * kitchen pages (the waiting screen, echo_status, OTA, the power overlay).
 *
 * Everything it shows comes from a public API — the clock from the system time,
 * the state from echo_ha/echo_voice, the answer from ECHO_EVT_HA_TEXT — so
 * nothing here reaches into another component's internals.
 */

#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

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

#define HEADER_H_PX       CONFIG_ECHO_SCREEN_HEADER_HEIGHT
#define HEADER_PAD_X      16
#define HEADER_ANSWER_PAD 8
#define HEADER_DOT_PX     10
#define HEADER_DOT_GAP    8

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
#define HEADER_VOL_GAP        48
#define HEADER_VOL_BTN        34
#define HEADER_VOL_BTN_RADIUS 8
#define HEADER_VOL_VALUE_W    44
#define HEADER_VOL_STEP       CONFIG_ECHO_SCREEN_HEADER_VOLUME_STEP
#define HEADER_VOL_HIT        ((HEADER_H_PX - HEADER_VOL_BTN) / 2 + 1)
#endif

#define HEADER_ANSWER_MS  CONFIG_ECHO_SCREEN_HEADER_ANSWER_MS
#define HEADER_TEXT_MAX   56

/* ------------------------------------------------------------------ states */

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
    bool ready;
    bool visible;

    lv_obj_t *box;
    lv_obj_t *clock;
    lv_obj_t *answer;
    lv_obj_t *dot;
    lv_obj_t *status;

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    lv_obj_t *vol_minus;
    lv_obj_t *vol_label;
    lv_obj_t *vol_plus;
    int       vol_shown;
#endif

    char    clock_text[16];
    char    answer_text[HEADER_TEXT_MAX + 1];
    uint8_t level;
} s_header;

/* The last answer, written by the event handler and read by the tick. */
static portMUX_TYPE s_answer_lock = portMUX_INITIALIZER_UNLOCKED;
static char         s_answer[HEADER_TEXT_MAX + 1];
static int64_t      s_answer_at_us;

/* -------------------------------------------------------------- the answer */

/* One line, at most HEADER_TEXT_MAX characters, "..." when cut. Runs on the
 * event-loop task, so it only fills a buffer. */
static void header_clip(const char *in, char *out, size_t size)
{
    if (out == NULL || size < 6) {
        if (out != NULL && size > 0) {
            out[0] = '\0';
        }
        return;
    }
    const size_t budget = size - 4;
    size_t       n = 0;
    bool         gap = false;
    bool         truncated = false;

    for (const char *p = in; p != NULL && *p != '\0'; p++) {
        const char c = *p;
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

/* ECHO_EVT_HA_TEXT: the text Charlie also speaks. Screen 0 is the feedback. */
static void header_text_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)id;
    const echo_ha_text_t *text = (const echo_ha_text_t *)data;
    if (text == NULL || text->screen != 0) {
        return;
    }
    char clipped[HEADER_TEXT_MAX + 1];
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

/* The last text Charlie pushed, or "" once it expired. */
static void header_answer_now(char *out, size_t size)
{
    out[0] = '\0';
    portENTER_CRITICAL(&s_answer_lock);
    const int64_t age_us = esp_timer_get_time() - s_answer_at_us;
    if (s_answer_at_us != 0 && age_us < (int64_t)HEADER_ANSWER_MS * 1000) {
        strncpy(out, s_answer, size - 1);
    }
    portEXIT_CRITICAL(&s_answer_lock);
    out[size - 1] = '\0';
}

/* -------------------------------------------------------------- the status */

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

/* The dot is red when the link is down, amber while waiting for the reply, muted
 * when nothing is happening and the accent whenever Charlie is listening/talking. */
static lv_color_t header_level_color(header_level_t level)
{
    switch (level) {
    case HEADER_LEVEL_OFF:
        return lv_color_hex(ES_COL_BAD);
    case HEADER_LEVEL_THINK:
        return lv_color_hex(ES_COL_WARN);
    case HEADER_LEVEL_LISTEN:
    case HEADER_LEVEL_SPEAK:
        return lv_color_hex(ES_COL_ACCENT);
    case HEADER_LEVEL_IDLE:
    default:
        return lv_color_hex(ES_COL_MUTED);
    }
}

/* ---------------------------------------------------------- the band build */

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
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

static void header_vol_cb(lv_event_t *e)
{
    const int delta = (int)(intptr_t)lv_event_get_user_data(e);
    int       v = echo_audio_get_volume() + delta * HEADER_VOL_STEP;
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
    lv_obj_remove_style_all(box);
    lv_obj_set_scrollable(box, false);
    lv_obj_set_clickable(box, false);
    lv_obj_set_style_bg_color(box, lv_color_hex(ES_COL_BG), 0);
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
    lv_obj_set_style_text_color(clock, lv_color_hex(ES_COL_TEXT), 0);
    lv_label_set_text(clock, "");

#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    lv_obj_t *vol = lv_obj_create(box);
    lv_obj_remove_style_all(vol);
    lv_obj_set_scrollable(vol, false);
    lv_obj_set_clickable(vol, false);
    lv_obj_set_size(vol, LV_SIZE_CONTENT, HEADER_H_PX);
    lv_obj_set_flex_flow(vol, LV_FLEX_FLOW_ROW);
    lv_obj_set_flex_align(vol, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    lv_obj_set_style_pad_left(vol, HEADER_VOL_GAP, 0);
    lv_obj_set_style_pad_column(vol, 6, 0);

    lv_obj_t *minus = lv_button_create(vol);
    lv_obj_set_size(minus, HEADER_VOL_BTN, HEADER_VOL_BTN);
    lv_obj_set_style_radius(minus, HEADER_VOL_BTN_RADIUS, 0);
    lv_obj_set_style_bg_color(minus, lv_color_hex(ES_COL_ACCENT), 0);
    lv_obj_set_style_shadow_width(minus, 0, 0);
    lv_obj_t *minus_l = lv_label_create(minus);
    lv_obj_set_style_text_font(minus_l, &echo_font_20, 0);
    lv_obj_set_style_text_color(minus_l, lv_color_hex(ES_COL_BG), 0);
    lv_label_set_text(minus_l, "-");
    lv_obj_center(minus_l);
    lv_obj_add_event_cb(minus, header_vol_cb, LV_EVENT_CLICKED, (void *)(intptr_t)-1);
    lv_obj_set_ext_click_area(minus, HEADER_VOL_HIT);

    lv_obj_t *vol_value = lv_label_create(vol);
    lv_obj_set_style_text_font(vol_value, &echo_font_20, 0);
    lv_obj_set_style_text_color(vol_value, lv_color_hex(ES_COL_TEXT), 0);
    lv_obj_set_width(vol_value, HEADER_VOL_VALUE_W);
    lv_obj_set_style_text_align(vol_value, LV_TEXT_ALIGN_CENTER, 0);
    lv_label_set_text(vol_value, "");

    lv_obj_t *plus = lv_button_create(vol);
    lv_obj_set_size(plus, HEADER_VOL_BTN, HEADER_VOL_BTN);
    lv_obj_set_style_radius(plus, HEADER_VOL_BTN_RADIUS, 0);
    lv_obj_set_style_bg_color(plus, lv_color_hex(ES_COL_ACCENT), 0);
    lv_obj_set_style_shadow_width(plus, 0, 0);
    lv_obj_t *plus_l = lv_label_create(plus);
    lv_obj_set_style_text_font(plus_l, &echo_font_20, 0);
    lv_obj_set_style_text_color(plus_l, lv_color_hex(ES_COL_BG), 0);
    lv_label_set_text(plus_l, "+");
    lv_obj_center(plus_l);
    lv_obj_add_event_cb(plus, header_vol_cb, LV_EVENT_CLICKED, (void *)(intptr_t)1);
    lv_obj_set_ext_click_area(plus, HEADER_VOL_HIT);
#endif

    lv_obj_t *answer = lv_label_create(box);
    lv_obj_set_style_text_font(answer, &echo_font_20, 0);
    lv_obj_set_style_text_color(answer, lv_color_hex(ES_COL_TEXT), 0);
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
    lv_obj_set_flex_align(row, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    lv_obj_set_style_pad_column(row, HEADER_DOT_GAP, 0);

    lv_obj_t *dot = lv_obj_create(row);
    lv_obj_remove_style_all(dot);
    lv_obj_set_scrollable(dot, false);
    lv_obj_set_clickable(dot, false);
    lv_obj_set_size(dot, HEADER_DOT_PX, HEADER_DOT_PX);
    lv_obj_set_style_radius(dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_opa(dot, LV_OPA_COVER, 0);
    lv_obj_set_style_bg_color(dot, lv_color_hex(ES_COL_ACCENT), 0);

    lv_obj_t *status = lv_label_create(row);
    lv_obj_set_style_text_font(status, &echo_font_16, 0);
    lv_obj_set_style_text_color(status, lv_color_hex(ES_COL_MUTED), 0);
    lv_label_set_text(status, "");

    s_header.box = box;
    s_header.clock = clock;
    s_header.answer = answer;
    s_header.dot = dot;
    s_header.status = status;
#if CONFIG_ECHO_SCREEN_HEADER_VOLUME
    s_header.vol_minus = minus;
    s_header.vol_label = vol_value;
    s_header.vol_plus = plus;
    s_header.vol_shown = -1;
#endif
    s_header.clock_text[0] = '\0';
    s_header.answer_text[0] = '\0';
    s_header.level = 0xFF;

    if (prev != NULL) {
        lv_display_set_default(prev);
    }
    ESP_LOGI(TAG, "band ready (%d px, answer %d ms)", HEADER_H_PX, HEADER_ANSWER_MS);
}

/* ------------------------------------------------------- the band refresh */

/* The clock is a plain HH:MM, rewritten only when the minute rolls over. */
static void header_set_clock(void)
{
    char        text[16] = "";
    time_t      now = time(NULL);
    struct tm   tm_now;
    if (now >= 1600000000 && localtime_r(&now, &tm_now) != NULL) {
        snprintf(text, sizeof(text), "%02d:%02d", tm_now.tm_hour, tm_now.tm_min);
    }
    if (strcmp(text, s_header.clock_text) == 0) {
        return;
    }
    strncpy(s_header.clock_text, text, sizeof(s_header.clock_text) - 1);
    s_header.clock_text[sizeof(s_header.clock_text) - 1] = '\0';
    lv_label_set_text(s_header.clock, s_header.clock_text);
}

static void header_set_answer(void)
{
    char text[HEADER_TEXT_MAX + 1];
    header_answer_now(text, sizeof(text));
    if (strcmp(text, s_header.answer_text) == 0) {
        return;
    }
    strncpy(s_header.answer_text, text, sizeof(s_header.answer_text) - 1);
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
    if (!es_pages_main_active()) {
        /* Not a kitchen page on the 10.1" panel: hide the band so the firmware's
         * own screens (waiting, status, OTA, power) keep their top. */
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
    esp_err_t err = echo_event_bus_subscribe(ECHO_EVT_HA_TEXT, header_text_handler, NULL);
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

