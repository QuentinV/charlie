/*
 * Kitchen-screen core.
 *
 * Owns the navigation queue and the service hook that runs on the echo_ui task
 * (inside the LVGL lock). The hook drains queued navigation, then ticks the
 * three pieces of UI: the main pages, the 3.5" aux view and the sticky header.
 * Every LVGL call happens here, on one task; the rest of the firmware only posts
 * to the queue or writes the model.
 *
 * Navigation: a swipe left/right changes page, except on the overview while a
 * recipe is cooking, where it moves through the recipe's steps. The nav bar
 * buttons post an absolute "go to page" request. Both go through the same
 * thread-safe queue, so an event-loop handler never touches LVGL.
 */

#include <string.h>

#include "sdkconfig.h"

#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

#include "echo_display.h"
#include "echo_events.h"
#include "echo_power.h"
#include "echo_screen.h"
#include "echo_screen_internal.h"
#include "echo_ui.h"

static const char *TAG = "echo_screen";

#define ES_NAV_QUEUE 8
#define ES_NAV_DRAIN 8

typedef struct {
    uint8_t kind; /* es_nav_kind_t */
    int     arg;
} es_nav_req_t;

static QueueHandle_t s_nav;
static bool          s_ready;
static bool          s_initialised;

/* The shopping list poll: page-scoped, on its own cadence. */
static uint8_t   s_shop_seen;    /*!< Page at the previous UI sample.  */
static uint32_t  s_shop_next_ms; /*!< When the next shopping poll is due. */

/* The recipe library: read once on entering the page, never polled. */
static uint8_t   s_recipes_seen; /*!< Page at the previous UI sample.  */

/* The active cooking session: re-read on entering the Cook page, then on its own
 * cadence (a voice turn can move the step while the page is on screen). */
static uint8_t   s_active_seen;    /*!< Page at the previous UI sample.  */
static uint32_t  s_active_next_ms; /*!< When the next session read is due. */

/* ------------------------------------------------------------- navigation */

void es_nav_post(es_nav_kind_t kind, int arg)
{
    if (s_nav == NULL) {
        return;
    }
    es_nav_req_t req = {(uint8_t)kind, arg};
    if (xQueueSend(s_nav, &req, 0) != pdTRUE) {
        ESP_LOGW(TAG, "nav queue full, request dropped");
    }
}

/* Runs on the UI task, under the LVGL lock. */
static void apply_nav(const es_nav_req_t *req)
{
    if (req->kind == ES_NAV_GOTO) {
        if (req->arg >= 0 && req->arg < ES_PAGE_COUNT) {
            (void)es_pages_show((uint8_t)req->arg);
        }
        return;
    }

    /* Swipe: inside the steps while a recipe is *cooking* on the overview, a page
     * change everywhere else — a finished dish shows its recap, not its steps. */
    es_active_t a;
    const bool  cooking = es_pages_current() == ES_PAGE_OVERVIEW && es_data_active_get(&a) &&
                         a.active && a.step_count > 1;
    if (cooking) {
        /* Server-authoritative: the step is painted now and posted to Charlie, so
         * a voice turn ("on en est ou ?") reads the same step. */
        (void)es_data_step_post(a.step_index + req->arg);
        return; /* the service tick refreshes the step labels */
    }

    int page = (int)es_pages_current() + req->arg;
    page = (page % ES_PAGE_COUNT + ES_PAGE_COUNT) % ES_PAGE_COUNT;
    (void)es_pages_show((uint8_t)page);
}

/* --------------------------------------------------------- the service hook */

static uint32_t es_now_ms(void)
{
    return (uint32_t)(esp_timer_get_time() / 1000);
}

static void service_hook(void *ctx)
{
    (void)ctx;

    es_nav_req_t req;
    for (int i = 0; i < ES_NAV_DRAIN; i++) {
        if (xQueueReceive(s_nav, &req, 0) != pdTRUE) {
            break;
        }
        apply_nav(&req);
    }

    es_pages_tick();
    es_aux_tick();
    es_header_tick();

    /* The shopping list polls on its own cadence, and only while its page is the
     * one on screen: swipe away and the polling stops. */
    const uint8_t page = es_pages_current();
    if (page == ES_PAGE_SHOPPING) {
        const uint32_t now = es_now_ms();
        if (s_shop_seen != ES_PAGE_SHOPPING || now >= s_shop_next_ms) {
            (void)es_data_shopping_refresh();
            s_shop_next_ms = now + (uint32_t)CONFIG_ECHO_SCREEN_SHOPPING_REFRESH;
        }
    }

    /* The recipe library is read once, when its page comes on screen — no poll.
     * A tap on "Rafraichir" refreshes it on demand. */
    if (page == ES_PAGE_RECIPES && s_recipes_seen != ES_PAGE_RECIPES) {
        (void)es_data_recipes_refresh();
    }

    /* The active cooking session is read when the Cook page comes on screen, then
     * on its own cadence: a voice turn or a browser can open a recipe, move a
     * step or finish the dish while the page is up. */
    if (page == ES_PAGE_OVERVIEW) {
        const uint32_t now = es_now_ms();
        if (s_active_seen != ES_PAGE_OVERVIEW || now >= s_active_next_ms) {
            (void)es_data_active_refresh();
            s_active_next_ms = now + (uint32_t)CONFIG_ECHO_SCREEN_ACTIVE_REFRESH;
        }
    }

    s_shop_seen = page;
    s_recipes_seen = page;
    s_active_seen = page;
}

/* --------------------------------------------------------------- gestures */

/*
 * Runs on the event-loop task, so it never touches LVGL: it only posts to the
 * queue. Only a horizontal swipe navigates — the PAJ7620U2's forward/backward
 * (a hand pushed at the panel) fires on every reach, so it stays ignored.
 */
static void handle_gesture(echo_screen_t panel, echo_gesture_kind_t kind)
{
    if (panel != ECHO_SCREEN_MAIN) {
        return; /* only the 10.1" panel has a touch surface */
    }
    switch (kind) {
    case ECHO_GESTURE_SWIPE_LEFT:
        es_nav_post(ES_NAV_SWIPE, 1);
        break;
    case ECHO_GESTURE_SWIPE_RIGHT:
        es_nav_post(ES_NAV_SWIPE, -1);
        break;
    default:
        ESP_LOGD(TAG, "gesture %d ignored: only swipe left/right navigates", (int)kind);
        break;
    }
}

static void gesture_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    if (data == NULL) {
        return;
    }
    if (id == ECHO_EVT_GESTURE) {
        const echo_gesture_t *g = (const echo_gesture_t *)data;
        handle_gesture(g->screen, g->kind);
    } else if (id == ECHO_EVT_AIR_GESTURE) {
        const echo_air_gesture_t *g = (const echo_air_gesture_t *)data;
        handle_gesture(ECHO_SCREEN_MAIN, g->kind);
    }
}

/* -------------------------------------------------------------------- API */

esp_err_t echo_screen_init(void)
{
    if (s_initialised) {
        return ESP_OK;
    }
    if (!echo_ui_ready()) {
        ESP_LOGE(TAG, "echo_ui_init() must run first");
        return ESP_ERR_INVALID_STATE;
    }

    s_nav = xQueueCreate(ES_NAV_QUEUE, sizeof(es_nav_req_t));
    if (s_nav == NULL) {
        ESP_LOGE(TAG, "nav queue not created");
        return ESP_ERR_NO_MEM;
    }

    es_data_init();

    esp_err_t err = es_header_init();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "header init: %s", esp_err_to_name(err));
    }

    err = echo_ui_set_service_hook(service_hook, NULL);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "service hook refused: %s", esp_err_to_name(err));
        return err;
    }

    err = echo_event_bus_subscribe(ECHO_EVT_GESTURE, gesture_handler, NULL);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "gesture subscribe failed: %s", esp_err_to_name(err));
    }
    err = echo_event_bus_subscribe(ECHO_EVT_AIR_GESTURE, gesture_handler, NULL);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "air gesture subscribe failed: %s", esp_err_to_name(err));
    }

    /* Both panels carry UI now: the 10.1" its pages, the 3.5" the clock / the
     * ingredients. Tell the power policy so neither backlight stays dark. */
    echo_power_panel_active(ECHO_DISPLAY_MAIN, true);
    echo_power_panel_active(ECHO_DISPLAY_AUX, true);

    err = es_rest_start();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "REST task not started: %s", esp_err_to_name(err));
    }

    s_ready = true;
    s_initialised = true;
    ESP_LOGI(TAG, "kitchen screen up");
    return ESP_OK;
}

bool echo_screen_ready(void)
{
    return s_ready;
}
