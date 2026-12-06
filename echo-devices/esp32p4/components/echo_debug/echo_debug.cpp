/*
 * On-screen debug overlay.
 *
 * Gated by CONFIG_ECHO_DEBUG_ENABLED. It paints the last recognised gesture into
 * a small box on the LVGL *top* layer of one panel
 * (CONFIG_ECHO_DEBUG_GESTURE_PANEL, the 3.5" aux panel by default), so a gesture
 * can be checked on the bench without a serial console.
 *
 * Why the top layer: echo_screen replaces a panel's active screen whenever it
 * shows a page (lv_screen_load), which would take any widget living on that
 * screen down with it. The top layer survives that swap, and lv_display.c keeps
 * the layer itself non-clickable, so the readout never swallows a touch meant for
 * the UI.
 *
 * Threading: the event handler runs on the event-loop task, so it only copies the
 * payload and wakes this component's own task; every LVGL call happens on that
 * task under echo_ui's lock, exactly like echo_status does.
 */
#include "echo_debug.h"

#include "sdkconfig.h"

#if defined(CONFIG_ECHO_DEBUG_ENABLED)

#include <stdio.h>
#include <string.h>

#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"

#include "esp_log.h"
#include "esp_timer.h"

#include "lvgl.h"

#include "echo_events.h"
#include "echo_ui.h"

static const char *TAG = "echo_debug";

/* Fonts are generated in echo_ui (Latin-1); reuse them so accents render. */
LV_FONT_DECLARE(echo_font_16);
LV_FONT_DECLARE(echo_font_20);

#define DBG_TASK_STACK      4096
#define DBG_TASK_PRIO       1 /* below echo_ui (3) and echo_status (2) */
#define DBG_LOCK_TIMEOUT_MS 500
#define DBG_TICK_MS         250

/* Palette mirrors echo_ui / echo_status. */
#define DBG_COL_PANEL  0x1B222B
#define DBG_COL_MUTED  0x93A0B0
#define DBG_COL_ACCENT 0x4CD07A

/* No gesture seen yet (echo_gesture_kind_t starts at 0 = TAP). */
#define DBG_KIND_IDLE (-1)

/* Panels that carry the readout, from the Kconfig choice. */
#if defined(CONFIG_ECHO_DEBUG_GESTURE_PANEL_MAIN) || \
    defined(CONFIG_ECHO_DEBUG_GESTURE_PANEL_BOTH)
#define DBG_SHOW_MAIN 1
#else
#define DBG_SHOW_MAIN 0
#endif
#if defined(CONFIG_ECHO_DEBUG_GESTURE_PANEL_AUX) || \
    defined(CONFIG_ECHO_DEBUG_GESTURE_PANEL_BOTH)
#define DBG_SHOW_AUX 1
#else
#define DBG_SHOW_AUX 0
#endif

typedef struct {
    int     kind;         /* echo_gesture_kind_t, DBG_KIND_IDLE = none yet. */
    int     screen;       /* echo_screen_t the event came from.             */
    uint8_t flags[2];     /* sensor raw flags (air gestures only).          */
    bool    air;          /* true for ECHO_EVT_AIR_GESTURE.                 */
    int64_t timestamp_us; /* esp_timer_get_time() at detection.             */
} dbg_gesture_t;

static SemaphoreHandle_t s_lock; /* guards s_latest */
static dbg_gesture_t     s_latest;
static TaskHandle_t      s_task;
static bool              s_ready;

#if CONFIG_ECHO_DEBUG_GESTURE_OVERLAY

typedef struct {
    lv_obj_t *box;
    lv_obj_t *name;
    lv_obj_t *detail;
} dbg_overlay_t;

typedef struct {
    echo_screen_t screen;
    bool          enabled;
} dbg_panel_t;

static const dbg_panel_t kPanels[] = {
    {ECHO_SCREEN_MAIN, DBG_SHOW_MAIN},
    {ECHO_SCREEN_AUX,  DBG_SHOW_AUX},
};

static dbg_overlay_t s_overlay[sizeof(kPanels) / sizeof(kPanels[0])];

#endif /* CONFIG_ECHO_DEBUG_GESTURE_OVERLAY */

#if CONFIG_ECHO_DEBUG_GESTURE_OVERLAY || CONFIG_ECHO_DEBUG_LOG_GESTURES
/* Human-readable name, shared by the readout and the log line. */
static const char *kind_name(echo_gesture_kind_t kind)
{
    switch (kind) {
    case ECHO_GESTURE_TAP:              return "TAP";
    case ECHO_GESTURE_SWIPE_LEFT:       return "SWIPE LEFT";
    case ECHO_GESTURE_SWIPE_RIGHT:      return "SWIPE RIGHT";
    case ECHO_GESTURE_SWIPE_UP:         return "SWIPE UP";
    case ECHO_GESTURE_SWIPE_DOWN:       return "SWIPE DOWN";
    case ECHO_GESTURE_FORWARD:          return "FORWARD";
    case ECHO_GESTURE_BACKWARD:         return "BACKWARD";
    case ECHO_GESTURE_CLOCKWISE:        return "CLOCKWISE";
    case ECHO_GESTURE_COUNTERCLOCKWISE: return "COUNTER-CLOCKWISE";
    case ECHO_GESTURE_WAVE:             return "WAVE";
    default:                            return "UNKNOWN";
    }
}
#endif

/* ------------------------------------------------------------ event handler */

/* Runs on the event-loop task, so it copies the payload and never draws. */
static void dbg_event_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;

    if (data == NULL || s_lock == NULL) {
        return;
    }

    dbg_gesture_t g = {};
    if (id == ECHO_EVT_AIR_GESTURE) {
        const echo_air_gesture_t *e = (const echo_air_gesture_t *)data;
        g.kind = (int)e->kind;
        g.screen = (int)ECHO_SCREEN_MAIN; /* the sensor hangs off the 10.1" */
        g.flags[0] = e->raw_flags[0];
        g.flags[1] = e->raw_flags[1];
        g.air = true;
        g.timestamp_us = e->timestamp_us;
    } else {
        const echo_gesture_t *e = (const echo_gesture_t *)data;
        g.kind = (int)e->kind;
        g.screen = (int)e->screen;
        g.air = false;
        g.timestamp_us = esp_timer_get_time();
    }

    if (xSemaphoreTake(s_lock, 0) != pdTRUE) {
        return; /* a stale readout beats blocking the event loop */
    }
    s_latest = g;
    xSemaphoreGive(s_lock);

#if CONFIG_ECHO_DEBUG_LOG_GESTURES
    ESP_LOGI(TAG, "gesture %s%s", kind_name((echo_gesture_kind_t)g.kind),
             g.air ? " (air)" : " (touch)");
#endif

    if (s_task != NULL) {
        xTaskNotifyGive(s_task);
    }
}

/* -------------------------------------------------------------- LVGL readout */

#if CONFIG_ECHO_DEBUG_GESTURE_OVERLAY

/* Build the readout for one panel; a no-op once it exists. Runs under the lock. */
static void overlay_install(dbg_overlay_t *o, lv_display_t *disp)
{
    if (o->box != NULL || disp == NULL) {
        return;
    }

    /* On the top layer: lv_screen_load() never touches it, and neither the layer
     * (lv_display.c clears its clickable flag) nor the box below accepts a press,
     * so taps keep reaching the widgets the bundle renderer drew. */
    o->box = lv_obj_create(lv_display_get_layer_top(disp));
    lv_obj_set_clickable(o->box, false);
    lv_obj_set_scrollable(o->box, false);
    lv_obj_set_width(o->box, LV_SIZE_CONTENT);
    lv_obj_set_height(o->box, LV_SIZE_CONTENT);
    lv_obj_set_style_bg_color(o->box, lv_color_hex(DBG_COL_PANEL), 0);
    lv_obj_set_style_bg_opa(o->box, LV_OPA_80, 0);
    lv_obj_set_style_radius(o->box, 8, 0);
    lv_obj_set_style_border_width(o->box, 1, 0);
    lv_obj_set_style_border_color(o->box, lv_color_hex(DBG_COL_MUTED), 0);
    lv_obj_set_style_border_opa(o->box, LV_OPA_40, 0);
    lv_obj_set_style_pad_all(o->box, 10, 0);
    lv_obj_set_style_pad_row(o->box, 2, 0);
    lv_obj_set_flex_flow(o->box, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_flex_align(o->box, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_START,
                          LV_FLEX_ALIGN_START);
    lv_obj_align(o->box, LV_ALIGN_TOP_LEFT, 8, 8);

    o->name = lv_label_create(o->box);
    lv_obj_set_clickable(o->name, false);
    lv_obj_set_style_text_font(o->name, &echo_font_20, 0);

    o->detail = lv_label_create(o->box);
    lv_obj_set_clickable(o->detail, false);
    lv_obj_set_style_text_font(o->detail, &echo_font_16, 0);
    lv_obj_set_style_text_color(o->detail, lv_color_hex(DBG_COL_MUTED), 0);

    lv_label_set_text(o->name, "Gesture: waiting");
    lv_label_set_text(o->detail, "no gesture since boot");
}

/* Compose the two lines. `idle` means no gesture has been seen yet or the last
 * one is older than the hold, and greys the box out. */
static void overlay_format(const dbg_gesture_t *g, bool idle, uint32_t age_ms,
                           char *name, size_t name_size, char *detail,
                           size_t detail_size)
{
    if (idle) {
        snprintf(name, name_size, "Gesture: waiting");
        if (g->kind == DBG_KIND_IDLE) {
            snprintf(detail, detail_size, "no gesture since boot");
        } else {
            snprintf(detail, detail_size, "last: %s, %u s ago",
                     kind_name((echo_gesture_kind_t)g->kind),
                     (unsigned)(age_ms / 1000));
        }
        return;
    }

    snprintf(name, name_size, "Gesture: %s", kind_name((echo_gesture_kind_t)g->kind));
    if (g->air) {
        snprintf(detail, detail_size, "air  flags 0x%02X / 0x%02X",
                 (unsigned)g->flags[0], (unsigned)g->flags[1]);
    } else {
        snprintf(detail, detail_size, "touch  screen %d", g->screen);
    }
}

/* Push one composed readout to every configured panel. Runs under the lock. */
static void overlay_apply(const char *name, const char *detail, bool idle)
{
    for (size_t i = 0; i < sizeof(kPanels) / sizeof(kPanels[0]); i++) {
        if (!kPanels[i].enabled) {
            continue;
        }
        dbg_overlay_t *o = &s_overlay[i];
        overlay_install(o, echo_ui_display(kPanels[i].screen));
        if (o->box == NULL) {
            continue; /* that panel is not up (yet) */
        }
        lv_label_set_text(o->name, name);
        lv_label_set_text(o->detail, detail);
        lv_obj_set_style_text_color(
            o->name, lv_color_hex(idle ? DBG_COL_MUTED : DBG_COL_ACCENT), 0);
    }
}

static void dbg_task(void *arg)
{
    (void)arg;
    ESP_LOGI(TAG, "readout task up (hold %d ms)", CONFIG_ECHO_DEBUG_GESTURE_HOLD_MS);

    /* Last text pushed to LVGL. The detail line carries the age, so it changes
     * about once a second even with no gesture; redrawing only on a real change
     * keeps the LVGL lock at roughly 1 Hz instead of one tick per DBG_TICK_MS. */
    char shown_name[64] = {};
    char shown_detail[64] = {};

    while (true) {
        (void)ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(DBG_TICK_MS));

        if (s_lock == NULL || xSemaphoreTake(s_lock, pdMS_TO_TICKS(20)) != pdTRUE) {
            continue;
        }
        dbg_gesture_t g = s_latest;
        xSemaphoreGive(s_lock);

        const bool     fresh = (g.kind != DBG_KIND_IDLE);
        const uint32_t age_ms =
            fresh ? (uint32_t)((esp_timer_get_time() - g.timestamp_us) / 1000) : 0;
        const bool idle = !fresh ||
            (CONFIG_ECHO_DEBUG_GESTURE_HOLD_MS > 0 &&
             age_ms > (uint32_t)CONFIG_ECHO_DEBUG_GESTURE_HOLD_MS);

        char name[64];
        char detail[64];
        overlay_format(&g, idle, age_ms, name, sizeof(name), detail, sizeof(detail));

        if (strcmp(name, shown_name) == 0 && strcmp(detail, shown_detail) == 0) {
            continue;
        }
        if (!echo_ui_lock(DBG_LOCK_TIMEOUT_MS)) {
            continue; /* retry on the next tick with the same text */
        }
        overlay_apply(name, detail, idle);
        echo_ui_unlock();

        strlcpy(shown_name, name, sizeof(shown_name));
        strlcpy(shown_detail, detail, sizeof(shown_detail));
    }
}

#endif /* CONFIG_ECHO_DEBUG_GESTURE_OVERLAY */

/* -------------------------------------------------------------------- API */

esp_err_t echo_debug_init(void)
{
    if (s_ready) {
        return ESP_OK;
    }
    if (!echo_ui_ready()) {
        ESP_LOGE(TAG, "echo_ui_init() must run first");
        return ESP_ERR_INVALID_STATE;
    }

    s_lock = xSemaphoreCreateMutex();
    if (s_lock == NULL) {
        ESP_LOGE(TAG, "mutex not created");
        return ESP_ERR_NO_MEM;
    }
    s_latest.kind = DBG_KIND_IDLE;

    esp_err_t err = echo_event_bus_subscribe(ECHO_EVT_AIR_GESTURE, dbg_event_handler, NULL);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "air gesture subscribe failed: %s", esp_err_to_name(err));
    }
    err = echo_event_bus_subscribe(ECHO_EVT_GESTURE, dbg_event_handler, NULL);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "touch gesture subscribe failed: %s", esp_err_to_name(err));
    }

#if CONFIG_ECHO_DEBUG_GESTURE_OVERLAY
    if (xTaskCreate(dbg_task, "echo_debug", DBG_TASK_STACK, NULL, DBG_TASK_PRIO,
                    &s_task) != pdPASS) {
        ESP_LOGE(TAG, "readout task not created");
        return ESP_ERR_NO_MEM;
    }
#endif

#if CONFIG_ECHO_DEBUG_LOG_GESTURES
    /* Per tag rather than CONFIG_LOG_DEFAULT_LEVEL_DEBUG: the gesture driver's
     * per-poll I2C failures become visible without drowning the LVGL/SDIO logs. */
    esp_log_level_set("echo_gesture", ESP_LOG_DEBUG);
#endif

    s_ready = true;
#if CONFIG_ECHO_DEBUG_GESTURE_OVERLAY
    ESP_LOGI(TAG, "debug overlay up (main %s, aux %s)", DBG_SHOW_MAIN ? "on" : "off",
             DBG_SHOW_AUX ? "on" : "off");
#else
    ESP_LOGI(TAG, "debug overlay up (readout disabled, logging only)");
#endif
    return ESP_OK;
}

bool echo_debug_ready(void)
{
    return s_ready;
}

#else /* !CONFIG_ECHO_DEBUG_ENABLED */

esp_err_t echo_debug_init(void)
{
    return ESP_OK;
}

bool echo_debug_ready(void)
{
    return false;
}

#endif /* CONFIG_ECHO_DEBUG_ENABLED */
