/*
 * Kitchen-screen model.
 *
 * A tiny, mutex-guarded snapshot of what the panels show: the timer rack, the
 * recipe library and the active cooking session. Nothing here touches LVGL; the
 * UI task reads the model through the getters and rewrites its labels when the
 * revision counter moved.
 *
 * The timers come from the WebSocket (`ECHO_EVT_TIMERS`, parsed by echo_ha);
 * the library and the session come from the REST task (`echo_screen_rest.cpp`).
 * Until those answer, `seed_mock()` fills the model so the pages are alive
 * on a bench with no server.
 */

#include <stdio.h>
#include <string.h>

#include "sdkconfig.h"

#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"

#include "echo_screen_internal.h"

static const char *TAG = "es_data";

static SemaphoreHandle_t s_lock;
static uint32_t          s_rev; /* bumped on every change */

static es_timer_t  s_timers[ES_TIMER_MAX];
static int         s_timer_count;
static es_recipe_t s_recipes[ES_RECIPE_MAX];
static int         s_recipe_count;
static es_shop_item_t s_shopping[ES_SHOP_MAX];
static int            s_shop_count;
static es_active_t s_active;

/* Dashboard — the `updateDisplays` push (screensUpdates), 10.1" only. */
static es_dash_screen_t s_displays[ES_DASH_SCREEN_MAX];
static int              s_display_count;

static bool ensure_lock(void)
{
    if (s_lock == NULL) {
        s_lock = xSemaphoreCreateMutex();
    }
    return s_lock != NULL;
}

/* Monotonic ms, like `es_now_ms()` in echo_screen.cpp: the rack's `at_ms`
 * anchor and the ageing in `es_data_timers_get()` both run off it. */
static uint32_t now_ms(void)
{
    return (uint32_t)(esp_timer_get_time() / 1000);
}

/* ---------------------------------------------------------------- mock seed */

#if CONFIG_ECHO_SCREEN_USE_MOCK_DATA

static void seed_timer(int i, bool live, const char *label, uint32_t remaining_ms,
                       uint32_t duration_ms)
{
    if (i < 0 || i >= ES_TIMER_MAX) {
        return;
    }
    memset(&s_timers[i], 0, sizeof(s_timers[i]));
    s_timers[i].live = live;
    snprintf(s_timers[i].label, sizeof(s_timers[i].label), "%s", label != NULL ? label : "");
    s_timers[i].remaining_ms = remaining_ms;
    s_timers[i].duration_ms = duration_ms;
    s_timers[i].at_ms = now_ms(); /* the mock rack ticks with the real one */
}

static void seed_recipe(int i, const char *id, const char *title, const char *summary)
{
    if (i < 0 || i >= ES_RECIPE_MAX) {
        return;
    }
    memset(&s_recipes[i], 0, sizeof(s_recipes[i]));
    snprintf(s_recipes[i].id, sizeof(s_recipes[i].id), "%s", id != NULL ? id : "");
    snprintf(s_recipes[i].title, sizeof(s_recipes[i].title), "%s", title != NULL ? title : "");
    snprintf(s_recipes[i].summary, sizeof(s_recipes[i].summary), "%s",
             summary != NULL ? summary : "");
}

static void seed_shop(int i, const char *name, const char *qty, bool taken)
{
    if (i < 0 || i >= ES_SHOP_MAX) {
        return;
    }
    memset(&s_shopping[i], 0, sizeof(s_shopping[i]));
    snprintf(s_shopping[i].name, sizeof(s_shopping[i].name), "%s", name != NULL ? name : "");
    snprintf(s_shopping[i].qty, sizeof(s_shopping[i].qty), "%s", qty != NULL ? qty : "");
    s_shopping[i].taken = taken;
}

static void seed_dash_text(int screen, int idx, const char *v, uint8_t ts, int16_t cx, int16_t cy)
{
    if (screen < 0 || screen >= ES_DASH_SCREEN_MAX || idx < 0 || idx >= ES_DASH_TEXT_MAX) {
        return;
    }
    es_dash_text_t *t = &s_displays[screen].texts[idx];
    t->ts = ts;
    t->cx = cx;
    t->cy = cy;
    snprintf(t->v, sizeof(t->v), "%s", v != NULL ? v : "");
}

/* A couple of drawn screens so the dashboard is alive on a bench with no
 * server; the first real push replaces them whole. */
static void seed_dash(void)
{
    memset(s_displays, 0, sizeof(s_displays));
    s_display_count = 2;

    s_displays[0].screen = 0;
    s_displays[0].count = 3;
    seed_dash_text(0, 0, "Salon", 1, 24, 24);
    seed_dash_text(0, 1, "21.5 C", 3, 24, 64);
    seed_dash_text(0, 2, "Hors ligne", 2, 24, 140);

    s_displays[1].screen = 1;
    s_displays[1].count = 2;
    seed_dash_text(1, 0, "Cuisine", 1, 24, 24);
    seed_dash_text(1, 1, "20 C", 3, 24, 64);
}

/* Fill the model so the pages render before any server answers. Replaced whole
 * the moment the REST task reads a real library. */
static void seed_mock(void)
{
    memset(s_timers, 0, sizeof(s_timers));
    memset(s_recipes, 0, sizeof(s_recipes));
    memset(s_shopping, 0, sizeof(s_shopping));
    memset(&s_active, 0, sizeof(s_active));

    s_timer_count = 2;
    seed_timer(0, true, "Pates", 4u * 60000u + 32000u, 8u * 60000u);
    seed_timer(1, true, "Four", 12u * 60000u + 10000u, 15u * 60000u);

    s_recipe_count = 3;
    seed_recipe(0, "gratin", "Gratin dauphinois", "Pommes de terre, creme, muscade");
    seed_recipe(1, "soupe", "Soupe a l'oignon", "Oignons, bouillon, gruyere");
    seed_recipe(2, "pates", "Pates bolognaise", "Pates, boeuf, tomate");

    s_shop_count = 4;
    seed_shop(0, "Pain", "2 piece", false);
    seed_shop(1, "Lait", "1 L", false);
    seed_shop(2, "Oeufs", "6 piece", false);
    seed_shop(3, "Beurre", "250 g", true);

    seed_dash();

    ESP_LOGI(TAG, "mock data: %d timers, %d recipes, %d shopping, %d dash screens", s_timer_count,
             s_recipe_count, s_shop_count, s_display_count);
}

#endif /* CONFIG_ECHO_SCREEN_USE_MOCK_DATA */

/* --------------------------------------------------------------- timer push */

/* ECHO_EVT_TIMERS: the server pushed the kitchen timers. Runs on the event-loop
 * task, so it only touches the model. */
static void timers_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)id;
    const echo_timers_t *push = (const echo_timers_t *)data;
    if (push != NULL) {
        es_data_timers_set(push);
    }
}

/* ECHO_EVT_HA_DISPLAYS: the server pushed the dashboard (screensUpdates). Runs on
 * the event-loop task, so it only touches the model. */
static void displays_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)id;
    const echo_ha_displays_t *push = (const echo_ha_displays_t *)data;
    if (push != NULL) {
        es_data_displays_set(push);
    }
}

/* ------------------------------------------------------------------- public */

void es_data_init(void)
{
    if (!ensure_lock()) {
        ESP_LOGE(TAG, "no mutex: model not seeded");
        return;
    }

    xSemaphoreTake(s_lock, portMAX_DELAY);
#if CONFIG_ECHO_SCREEN_USE_MOCK_DATA
    seed_mock();
#endif
    s_rev = 1;
    xSemaphoreGive(s_lock);

    esp_err_t err = echo_event_bus_subscribe(ECHO_EVT_TIMERS, timers_event, NULL);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "timers subscribe failed: %s", esp_err_to_name(err));
    }

    err = echo_event_bus_subscribe(ECHO_EVT_HA_DISPLAYS, displays_event, NULL);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "displays subscribe failed: %s", esp_err_to_name(err));
    }
}

void es_data_timers_set(const echo_timers_t *push)
{
    if (push == NULL || !ensure_lock()) {
        return;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    const uint32_t at = now_ms(); /* one anchor for the whole rack */
    int count = push->count;
    if (count > ES_TIMER_MAX) {
        count = ES_TIMER_MAX;
    }
    memset(s_timers, 0, sizeof(s_timers));
    for (int i = 0; i < count; i++) {
        s_timers[i].live = push->timers[i].live;
        snprintf(s_timers[i].label, sizeof(s_timers[i].label), "%s", push->timers[i].label);
        s_timers[i].remaining_ms = push->timers[i].remaining_ms;
        s_timers[i].duration_ms = push->timers[i].duration_ms;
        s_timers[i].at_ms = at;
    }
    s_timer_count = count;
    s_rev++;
    xSemaphoreGive(s_lock);
}

int es_data_timers_get(es_timer_t *out, int max)
{
    if (out == NULL || max <= 0 || !ensure_lock()) {
        return 0;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    int n = s_timer_count < max ? s_timer_count : max;
    memcpy(out, s_timers, (size_t)n * sizeof(out[0]));
    xSemaphoreGive(s_lock);

    /* A push only carries the rack when it changes: age every live card from
     * its anchor here, so the overview ticks the countdown on its own heartbeat.
     * The model keeps the raw snapshot; only this copy is aged. */
    const uint32_t now = now_ms();
    for (int i = 0; i < n; i++) {
        if (!out[i].live || out[i].at_ms == 0) {
            continue;
        }
        const uint32_t elapsed = now - out[i].at_ms;
        out[i].remaining_ms =
            out[i].remaining_ms > elapsed ? out[i].remaining_ms - elapsed : 0;
    }
    return n;
}

bool es_data_timer_ticking(void)
{
    if (!ensure_lock()) {
        return false;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    bool ticking = false;
    for (int i = 0; i < s_timer_count; i++) {
        if (s_timers[i].live) {
            ticking = true;
            break;
        }
    }
    xSemaphoreGive(s_lock);
    return ticking;
}

void es_data_displays_set(const echo_ha_displays_t *displays)
{
    if (displays == NULL || !ensure_lock()) {
        return;
    }
    int count = displays->count;
    if (count > ES_DASH_SCREEN_MAX) {
        count = ES_DASH_SCREEN_MAX;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    memset(s_displays, 0, sizeof(s_displays));
    for (int i = 0; i < count; i++) {
        s_displays[i].screen = displays->screens[i].screen;
        int texts = displays->screens[i].count;
        if (texts > ES_DASH_TEXT_MAX) {
            texts = ES_DASH_TEXT_MAX;
        }
        s_displays[i].count = (uint8_t)texts;
        for (int j = 0; j < texts; j++) {
            const echo_ha_disp_text_t *src = &displays->screens[i].texts[j];
            es_dash_text_t            *dst = &s_displays[i].texts[j];
            dst->ts = src->ts;
            dst->cx = src->cx;
            dst->cy = src->cy;
            dst->r = src->r;
            snprintf(dst->v, sizeof(dst->v), "%s", src->v);
        }
    }
    s_display_count = count;
    s_rev++;
    xSemaphoreGive(s_lock);
}

int es_data_displays_get(es_dash_screen_t *out, int max)
{
    if (out == NULL || max <= 0 || !ensure_lock()) {
        return 0;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    int n = s_display_count < max ? s_display_count : max;
    memcpy(out, s_displays, (size_t)n * sizeof(out[0]));
    xSemaphoreGive(s_lock);
    return n;
}

int es_data_recipes_get(es_recipe_t *out, int max)
{
    if (out == NULL || max <= 0 || !ensure_lock()) {
        return 0;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    int n = s_recipe_count < max ? s_recipe_count : max;
    memcpy(out, s_recipes, (size_t)n * sizeof(out[0]));
    xSemaphoreGive(s_lock);
    return n;
}

int es_data_shopping_get(es_shop_item_t *out, int max)
{
    if (out == NULL || max <= 0 || !ensure_lock()) {
        return 0;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    int n = s_shop_count < max ? s_shop_count : max;
    memcpy(out, s_shopping, (size_t)n * sizeof(out[0]));
    xSemaphoreGive(s_lock);
    return n;
}

bool es_data_active_get(es_active_t *out)
{
    if (out == NULL || !ensure_lock()) {
        return false;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    *out = s_active;
    /* A finished dish is still a session the panel shows (its recap): only `false`
     * means idle. The pages tell the two apart with `active` / `finished`. */
    bool present = s_active.active || s_active.finished;
    xSemaphoreGive(s_lock);
    return present;
}

void es_data_recipes_set(const es_recipe_t *recipes, int count)
{
    if (!ensure_lock()) {
        return;
    }
    if (count < 0) {
        count = 0;
    }
    if (count > ES_RECIPE_MAX) {
        count = ES_RECIPE_MAX;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    memset(s_recipes, 0, sizeof(s_recipes));
    if (recipes != NULL) {
        memcpy(s_recipes, recipes, (size_t)count * sizeof(s_recipes[0]));
    }
    s_recipe_count = count;
    s_rev++;
    xSemaphoreGive(s_lock);
}

void es_data_shopping_set(const es_shop_item_t *items, int count)
{
    if (!ensure_lock()) {
        return;
    }
    if (count < 0) {
        count = 0;
    }
    if (count > ES_SHOP_MAX) {
        count = ES_SHOP_MAX;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    memset(s_shopping, 0, sizeof(s_shopping));
    if (items != NULL) {
        memcpy(s_shopping, items, (size_t)count * sizeof(s_shopping[0]));
    }
    s_shop_count = count;
    s_rev++;
    xSemaphoreGive(s_lock);
}

void es_data_active_set(const es_active_t *active)
{
    if (active == NULL || !ensure_lock()) {
        return;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    s_active = *active;
    s_rev++;
    xSemaphoreGive(s_lock);
}

void es_data_step_set(int index)
{
    if (!ensure_lock()) {
        return;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    int count = s_active.step_count;
    /* A finished dish shows its recap, not its steps: there is no step to move. */
    if (count > 0 && !s_active.finished) {
        if (index < 0) {
            index = 0;
        } else if (index > count - 1) {
            index = count - 1;
        }
        if (index != s_active.step_index) {
            s_active.step_index = index;
            s_rev++;
        }
    }
    xSemaphoreGive(s_lock);
}

uint32_t es_data_rev(void)
{
    if (!ensure_lock()) {
        return 0;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    uint32_t rev = s_rev;
    xSemaphoreGive(s_lock);
    return rev;
}
