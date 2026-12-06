/*
 * echo_power — panel idle-sleep policy.
 *
 * One task owns the backlights. Event-bus handlers only update two flags and a
 * deadline under a critical section and then wake the task, which applies the
 * resulting backlight state outside the lock (the DSI switch is an I2C write, so
 * it must not run under a spinlock).
 *
 * The panel states are intentionally tiny: "content" (a screen wants the panel
 * lit) and "deadline" (when to drop the light again). The backlight is on exactly
 * when there is content and the deadline has not passed.
 */
#include "echo_power.h"

#include "sdkconfig.h"

#if defined(CONFIG_ECHO_POWER_ENABLED)

#include <stdint.h>

#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "echo_events.h"

static const char *TAG = "echo_power";

#define PWR_TASK_STACK 3072
#define PWR_TASK_PRIO  2

/* Values match echo_display_id_t (MAIN = 0, AUX = 1). */
#define PWR_PANELS 2

typedef struct {
    bool     managed;      /* panel is ready and this layer owns its backlight      */
    bool     controllable; /* a set attempt was accepted (not ESP_ERR_NOT_SUPPORTED) */
    bool     content;      /* a screen wants the panel lit                          */
    bool     on;           /* backlight state we last set                           */
    uint32_t idle_ms;      /* sleep after this idle time; 0 = never                 */
    int64_t  deadline_us;  /* esp_timer_get_time() to sleep; 0 = no deadline        */
} pwr_panel_t;

static pwr_panel_t  s_panel[PWR_PANELS];
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static TaskHandle_t s_task;
static bool         s_ready;

/* ------------------------------------------------------------------- apply */

/* Bring each panel's backlight in line with content/deadline. Runs on the task;
 * takes the state under the lock and does the I2C/GPIO work outside it. */
static void pwr_apply(void)
{
    const int64_t now = esp_timer_get_time();

    for (int i = 0; i < PWR_PANELS; i++) {
        bool    managed, controllable, content, on;
        int64_t deadline;

        taskENTER_CRITICAL(&s_lock);
        managed      = s_panel[i].managed;
        controllable = s_panel[i].controllable;
        content      = s_panel[i].content;
        on           = s_panel[i].on;
        deadline     = s_panel[i].deadline_us;
        taskEXIT_CRITICAL(&s_lock);

        if (!managed || !controllable) {
            continue;
        }

        const bool desired = content && (deadline == 0 || now < deadline);
        if (desired == on) {
            continue;
        }

        const char *name = (i == ECHO_DISPLAY_MAIN) ? "main" : "aux";
        esp_err_t err = echo_display_set_backlight((echo_display_id_t)i, desired);
        if (err == ESP_OK) {
            taskENTER_CRITICAL(&s_lock);
            s_panel[i].on = desired;
            taskEXIT_CRITICAL(&s_lock);
            ESP_LOGI(TAG, "%s panel -> backlight %s", name, desired ? "on" : "off");
        } else if (err == ESP_ERR_NOT_SUPPORTED) {
            /* No software backlight (SPI BL GPIO = -1): stop trying, keep it lit. */
            taskENTER_CRITICAL(&s_lock);
            s_panel[i].controllable = false;
            taskEXIT_CRITICAL(&s_lock);
            ESP_LOGW(TAG, "%s panel has no controllable backlight; leaving it lit", name);
        } else {
            ESP_LOGW(TAG, "%s backlight %s failed: %s", name, desired ? "on" : "off",
                     esp_err_to_name(err));
        }
    }
}

/* ------------------------------------------------------------------ events */

/* A recorded user action: restarts the idle window of every lit panel. Kept
 * cheap — the event handlers run on the event-loop task. */
static void pwr_kick(void)
{
    const int64_t now = esp_timer_get_time();
    bool wake = false;

    taskENTER_CRITICAL(&s_lock);
    for (int i = 0; i < PWR_PANELS; i++) {
        if (s_panel[i].managed && s_panel[i].content && s_panel[i].idle_ms > 0) {
            s_panel[i].deadline_us = now + (int64_t)s_panel[i].idle_ms * 1000;
            wake = true;
        }
    }
    taskEXIT_CRITICAL(&s_lock);

    if (wake && s_task != NULL) {
        xTaskNotifyGive(s_task);
    }
}

/* Set whether a panel has content to show; arms or clears its deadline. */
static void pwr_set_content(echo_display_id_t id, bool content)
{
    const int idx = (int)id;
    if (idx < 0 || idx >= PWR_PANELS) {
        return;
    }

    const int64_t now = esp_timer_get_time();
    taskENTER_CRITICAL(&s_lock);
    s_panel[idx].content = content;
    if (!content) {
        s_panel[idx].deadline_us = 0;
    } else if (s_panel[idx].idle_ms > 0) {
        s_panel[idx].deadline_us = now + (int64_t)s_panel[idx].idle_ms * 1000;
    }
    taskEXIT_CRITICAL(&s_lock);

    if (s_task != NULL) {
        xTaskNotifyGive(s_task);
    }
}

static void power_event_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;

    switch ((echo_event_id_t)id) {
    case ECHO_EVT_WAKE_WORD:
    case ECHO_EVT_HA_TTS_START:
        /* The user spoke to Charlie (or a reply is playing): keep the UI awake. */
        pwr_kick();
        break;

    case ECHO_EVT_GESTURE: {
        const echo_gesture_t *g = (const echo_gesture_t *)data;
        if (g == NULL || g->screen == ECHO_SCREEN_MAIN) {
            pwr_kick();
        }
        break;
    }

    case ECHO_EVT_AIR_GESTURE: {
        const echo_air_gesture_t *g = (const echo_air_gesture_t *)data;
        if (g != NULL &&
            (g->kind == ECHO_GESTURE_WAVE || g->kind == ECHO_GESTURE_FORWARD)) {
            /* The proximity trigger: a hand moving towards the panel. */
            ESP_LOGI(TAG, "proximity gesture (%d): waking main panel", (int)g->kind);
        }
        pwr_kick();
        break;
    }

    case ECHO_EVT_UI_PAGE_CHANGED: {
        const echo_ui_page_t *p = (const echo_ui_page_t *)data;
        if (p != NULL && p->screen == ECHO_SCREEN_AUX) {
            /* A template page is now showing on the 3.5" panel: light it. */
            pwr_set_content(ECHO_DISPLAY_AUX, true);
        }
        pwr_kick();
        break;
    }

    default:
        break;
    }
}

/* -------------------------------------------------------------------- task */

static void power_task(void *arg)
{
    (void)arg;
    pwr_apply();

    while (true) {
        const int64_t now = esp_timer_get_time();
        int64_t soonest = INT64_MAX;

        taskENTER_CRITICAL(&s_lock);
        for (int i = 0; i < PWR_PANELS; i++) {
            if (s_panel[i].managed && s_panel[i].controllable && s_panel[i].content &&
                s_panel[i].deadline_us != 0) {
                int64_t d = s_panel[i].deadline_us - now;
                if (d < 0) {
                    d = 0;
                }
                if (d < soonest) {
                    soonest = d;
                }
            }
        }
        taskEXIT_CRITICAL(&s_lock);

        TickType_t wait = portMAX_DELAY;
        if (soonest != INT64_MAX) {
            wait = pdMS_TO_TICKS((uint32_t)(soonest / 1000)) + 1; /* +1 so due is seen */
        }

        (void)ulTaskNotifyTake(pdTRUE, wait);
        pwr_apply();
    }
}

/* --------------------------------------------------------------------- API */

esp_err_t echo_power_init(void)
{
    if (s_ready) {
        return ESP_OK;
    }

    s_panel[ECHO_DISPLAY_MAIN].managed = echo_display_ready(ECHO_DISPLAY_MAIN);
    s_panel[ECHO_DISPLAY_MAIN].idle_ms = CONFIG_ECHO_POWER_MAIN_IDLE_MS;

#ifdef CONFIG_ECHO_POWER_AUX_ENABLED
    s_panel[ECHO_DISPLAY_AUX].managed = echo_display_ready(ECHO_DISPLAY_AUX);
    s_panel[ECHO_DISPLAY_AUX].idle_ms = CONFIG_ECHO_POWER_AUX_IDLE_MS;
#else
    s_panel[ECHO_DISPLAY_AUX].managed = false;
#endif

    for (int i = 0; i < PWR_PANELS; i++) {
        s_panel[i].controllable = s_panel[i].managed;
        s_panel[i].on = echo_display_backlight_on((echo_display_id_t)i);
    }

    const echo_event_id_t ids[] = {
        ECHO_EVT_WAKE_WORD,   ECHO_EVT_HA_TTS_START, ECHO_EVT_GESTURE,
        ECHO_EVT_AIR_GESTURE, ECHO_EVT_UI_PAGE_CHANGED,
    };
    for (size_t i = 0; i < sizeof(ids) / sizeof(ids[0]); i++) {
        esp_err_t err = echo_event_bus_subscribe(ids[i], power_event_handler, NULL);
        if (err != ESP_OK) {
            ESP_LOGW(TAG, "subscribe to event %d failed: %s", (int)ids[i],
                     esp_err_to_name(err));
        }
    }

    if (xTaskCreate(power_task, "echo_power", PWR_TASK_STACK, NULL, PWR_TASK_PRIO,
                    &s_task) != pdPASS) {
        ESP_LOGE(TAG, "power task not created");
        s_task = NULL;
        return ESP_ERR_NO_MEM;
    }

    /* MAIN carries the boot screen and the Charlie UI: start it awake. The aux
     * panel is dark until the bundle renderer reports a page for it. */
    pwr_set_content(ECHO_DISPLAY_MAIN, true);
    pwr_set_content(ECHO_DISPLAY_AUX, false);

    s_ready = true;
    ESP_LOGI(TAG, "panel power policy up (main idle %d ms)",
             (int)CONFIG_ECHO_POWER_MAIN_IDLE_MS);
    return ESP_OK;
}

bool echo_power_ready(void)
{
    return s_ready;
}

void echo_power_panel_active(echo_display_id_t id, bool active)
{
    if (!s_ready) {
        return;
    }
    pwr_set_content(id, active);
}

void echo_power_wake(echo_display_id_t id)
{
    if (!s_ready) {
        return;
    }
    const int idx = (int)id;
    if (idx < 0 || idx >= PWR_PANELS) {
        return;
    }

    const int64_t now = esp_timer_get_time();
    taskENTER_CRITICAL(&s_lock);
    if (s_panel[idx].content && s_panel[idx].idle_ms > 0) {
        s_panel[idx].deadline_us = now + (int64_t)s_panel[idx].idle_ms * 1000;
    }
    taskEXIT_CRITICAL(&s_lock);

    if (s_task != NULL) {
        xTaskNotifyGive(s_task);
    }
}

#else /* !CONFIG_ECHO_POWER_ENABLED */

esp_err_t echo_power_init(void) { return ESP_OK; }
bool      echo_power_ready(void) { return false; }
void      echo_power_panel_active(echo_display_id_t id, bool active)
{
    (void)id;
    (void)active;
}
void echo_power_wake(echo_display_id_t id) { (void)id; }

#endif /* CONFIG_ECHO_POWER_ENABLED */

