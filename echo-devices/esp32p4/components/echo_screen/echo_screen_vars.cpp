/*
 * Variable store.
 *
 * Two kinds of variables live here:
 *
 *   * `core.*` — device-local. The owning component registers a getter; the
 *     service tick calls it when its ttl elapses and pushes a change to the
 *     widgets bound to that path. Nothing polls on its own.
 *   * `external.*` — resolved by Charlie. The fetch task batches the due paths
 *     into one request and stores the answers here with their ttl.
 *
 * Either kind can be written from another task (the fetch task, the event loop).
 * Such a write only raises the variable's `dirty` flag; es_vars_tick() drains the
 * flags on the UI task, under the LVGL lock, so every LVGL call stays on one task
 * and a batch of answers cannot lose any of its values.
 *
 * Values are plain strings: the bundle declares a type only to decide how to
 * format a float, everything else is already text by the time it reaches LVGL.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"

#include "echo_display.h"
#include "echo_events.h"
#include "echo_ha.h"
#include "echo_screen_internal.h"

static const char *TAG = "es_vars";

/* Last sensor sample, kept for the `core.sensors.*` providers. */
static int32_t  s_last_temperature_milli_c;
static uint16_t s_last_humidity_permille;

/* ES_VAR_PATH_MAX / ES_VAR_VALUE_MAX come from echo_screen_internal.h. */

typedef struct {
    char              path[ES_VAR_PATH_MAX];
    char              value[ES_VAR_VALUE_MAX];
    bool              valid;
    bool              stale;
    /*
     * A value written from another task (an HTTP answer, a gesture) only raises
     * this flag; es_vars_tick() drains the flags on the UI task, under the LVGL
     * lock. One flag per variable — and not one pending path for the whole store
     * — is what lets a whole batch through: es_vars_set_remote() runs once per
     * value of an answer, and a single slot would keep only the last of them,
     * leaving the other widgets on a stale string until their value moved again.
     */
    bool              dirty;
    bool              force; /* remote: ask on the next fetch, whatever the ttl */
    uint8_t           kind; /* es_var_kind_t */
    uint8_t           type; /* es_var_type_t */
    uint32_t          ttl_ms;
    uint32_t          last_update_ms;
    echo_var_getter_t getter; /* local only */
    void             *ctx;
} es_var_t;

static es_var_t        *s_vars;
static uint16_t         s_var_count;
static SemaphoreHandle_t s_lock;

static uint32_t now_ms(void)
{
    return (uint32_t)(esp_timer_get_time() / 1000);
}

static bool ensure_lock(void)
{
    if (s_lock == NULL) {
        s_lock = xSemaphoreCreateMutex();
        if (s_lock == NULL) {
            return false;
        }
    }
    return true;
}

static es_var_t *find(const char *path)
{
    if (path == NULL) {
        return NULL;
    }
    for (uint16_t i = 0; i < s_var_count; i++) {
        if (strcmp(s_vars[i].path, path) == 0) {
            return &s_vars[i];
        }
    }
    return NULL;
}

static es_var_t *create(const char *path)
{
    if (s_var_count >= ES_MAX_VARS) {
        ESP_LOGW(TAG, "variable table full (%u), dropping %s", s_var_count, path);
        return NULL;
    }
    if (s_vars == NULL) {
        s_vars = (es_var_t *)calloc(ES_MAX_VARS, sizeof(es_var_t));
        if (s_vars == NULL) {
            return NULL;
        }
    }
    es_var_t *v = &s_vars[s_var_count++];
    memset(v, 0, sizeof(*v));
    strncpy(v->path, path, sizeof(v->path) - 1);
    v->kind = ES_VAR_LOCAL;
    v->type = ES_VAR_STRING;
    return v;
}

/* ------------------------------------------------------------ public API */

esp_err_t echo_screen_var_register(const char *path, echo_var_getter_t getter, void *ctx)
{
    if (path == NULL || getter == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    if (!ensure_lock()) {
        return ESP_ERR_NO_MEM;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);

    es_var_t *v = find(path);
    if (v == NULL) {
        v = create(path);
    }
    if (v != NULL) {
        v->getter = getter;
        v->ctx = ctx;
        v->kind = ES_VAR_LOCAL;
    }
    xSemaphoreGive(s_lock);
    return v != NULL ? ESP_OK : ESP_ERR_NO_MEM;
}

esp_err_t echo_screen_var_unregister(const char *path)
{
    if (path == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    if (!ensure_lock()) {
        return ESP_ERR_NO_MEM;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    es_var_t *v = find(path);
    if (v != NULL) {
        v->getter = NULL;
        v->ctx = NULL;
    }
    xSemaphoreGive(s_lock);
    return v != NULL ? ESP_OK : ESP_ERR_NOT_FOUND;
}

esp_err_t echo_screen_var_set(const char *path, const char *value)
{
    if (path == NULL || value == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    if (!ensure_lock()) {
        return ESP_ERR_NO_MEM;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    es_var_t *v = find(path);
    if (v == NULL) {
        v = create(path);
    }
    if (v != NULL) {
        if (!v->valid || strcmp(v->value, value) != 0) {
            strncpy(v->value, value, sizeof(v->value) - 1);
            v->value[sizeof(v->value) - 1] = '\0';
            /* Drained by es_vars_tick() on the UI task, never here. */
            v->dirty = true;
        }
        v->valid = true;
        v->stale = false;
        v->last_update_ms = now_ms();
    }
    xSemaphoreGive(s_lock);
    return v != NULL ? ESP_OK : ESP_ERR_NO_MEM;
}

void es_vars_set_remote(const char *path, const char *value, bool stale)
{
    if (path == NULL || value == NULL) {
        return;
    }
    if (!ensure_lock()) {
        return;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    es_var_t *v = find(path);
    if (v == NULL) {
        v = create(path);
    }
    if (v != NULL) {
        v->kind = ES_VAR_REMOTE;
        /* The stale transition matters too: it is what dims the value offline. */
        if (!v->valid || v->stale != stale || strcmp(v->value, value) != 0) {
            strncpy(v->value, value, sizeof(v->value) - 1);
            v->value[sizeof(v->value) - 1] = '\0';
            /* Drained by es_vars_tick() on the UI task, never here. */
            v->dirty = true;
        }
        v->valid = true;
        v->stale = stale;
        v->force = false; /* the request was answered: back on the ttl */
        v->last_update_ms = now_ms();
    }
    xSemaphoreGive(s_lock);
}

/*
 * Ask for every `external.*` value on the next fetch, whatever its ttl.
 *
 * Called when the device has just asked Charlie to change something (a `call`
 * action): the state that answers it would otherwise wait for the variable's own
 * ttl — up to seconds — before the panel caught up. The forced paths are handed
 * out by es_vars_due_remote() and the flag is dropped there, so one request is
 * made and the ttl then takes over again.
 */
void es_vars_invalidate_remote(void)
{
    if (!ensure_lock()) {
        return;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    for (uint16_t i = 0; i < s_var_count; i++) {
        if (s_vars[i].kind == ES_VAR_REMOTE) {
            s_vars[i].force = true;
        }
    }
    xSemaphoreGive(s_lock);
}

size_t es_vars_due_remote(const char **paths, size_t max)
{
    if (paths == NULL || max == 0 || !ensure_lock()) {
        return 0;
    }
    size_t   count = 0;
    uint32_t now = now_ms();
    xSemaphoreTake(s_lock, portMAX_DELAY);
    for (uint16_t i = 0; i < s_var_count && count < max; i++) {
        es_var_t *v = &s_vars[i];
        if (v->kind != ES_VAR_REMOTE) {
            continue;
        }
        /* Asked for on purpose (a `call` action just went out): hand it over and
         * drop the flag, the ttl takes over again. */
        if (v->force) {
            v->force = false;
            paths[count++] = v->path;
            continue;
        }
        /* ttl 0 means "ask once, keep the answer". */
        if (v->valid && (v->ttl_ms == 0 || (now - v->last_update_ms) < v->ttl_ms)) {
            continue;
        }
        paths[count++] = v->path;
    }
    xSemaphoreGive(s_lock);
    return count;
}

uint32_t es_vars_next_remote_due_ms(void)
{
    if (!ensure_lock()) {
        return UINT32_MAX;
    }

    uint32_t now  = now_ms();
    uint32_t next = UINT32_MAX;
    xSemaphoreTake(s_lock, portMAX_DELAY);
    for (uint16_t i = 0; i < s_var_count; i++) {
        es_var_t *v = &s_vars[i];
        if (v->kind != ES_VAR_REMOTE) {
            continue;
        }
        /* Invalidated by an action: due on the next wake, not on the ttl. */
        if (v->force) {
            next = 0;
            break;
        }
        /* ttl 0 means "ask once, keep the answer": never due again. */
        if (v->ttl_ms == 0) {
            continue;
        }
        if (!v->valid) {
            next = 0;
            break;
        }
        uint32_t elapsed = now - v->last_update_ms;
        uint32_t wait_ms = elapsed >= v->ttl_ms ? 0 : v->ttl_ms - elapsed;
        if (wait_ms < next) {
            next = wait_ms;
        }
    }
    xSemaphoreGive(s_lock);
    return next;
}

const char *echo_screen_var_get(const char *path)
{
    static char     s_scratch[ES_VAR_VALUE_MAX];
    if (path == NULL) {
        return NULL;
    }
    if (!ensure_lock()) {
        return NULL;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    es_var_t *v = find(path);
    const char *out = NULL;
    if (v != NULL && v->valid) {
        strncpy(s_scratch, v->value, sizeof(s_scratch) - 1);
        s_scratch[sizeof(s_scratch) - 1] = '\0';
        out = s_scratch;
    }
    xSemaphoreGive(s_lock);
    return out;
}

void es_vars_format(const char *path, uint8_t type, uint8_t precision, char *out, size_t size)
{
    const char *raw = echo_screen_var_get(path);
    if (out == NULL || size == 0) {
        return;
    }
    if (raw == NULL) {
        out[0] = '\0';
        return;
    }
    if (type == ES_VAR_FLOAT && precision > 0 && precision <= 4) {
        snprintf(out, size, "%.*f", precision, strtod(raw, NULL));
    } else {
        strncpy(out, raw, size - 1);
        out[size - 1] = '\0';
    }
}

/* --------------------------------------------------------------- the tick */

/*
 * Called from the UI service hook on every iteration.
 *
 * Two things produce work here: a value written from another task (its `dirty`
 * flag) and a local getter whose ttl has elapsed. Both end up as a path in
 * `drain`, which is applied to the widgets after the lock is released — the
 * flags are cleared under the lock so a write that lands mid-tick is not lost,
 * and every LVGL call stays on the UI task.
 *
 * `drain` holds *pointers* into the store: the table is calloc()ed once for
 * ES_MAX_VARS and only appended to, so a slot never moves. Copying path and
 * value per changed variable (the previous shape) cost ~10 KB of the 24 KB UI
 * task stack on every tick; this costs 512 bytes. A variable can be added at
 * most once per tick, so no path is refreshed twice.
 */
void es_vars_tick(void)
{
    if (!ensure_lock()) {
        return;
    }

    const char *drain[ES_MAX_VARS];
    uint16_t    drain_count = 0;
    const uint32_t now = now_ms();

    xSemaphoreTake(s_lock, portMAX_DELAY);
    for (uint16_t i = 0; i < s_var_count; i++) {
        es_var_t *v = &s_vars[i];
        bool      queued = false;

        /* Written by the fetch task (an HTTP answer) or the event loop. */
        if (v->dirty) {
            v->dirty = false;
            if (drain_count < ES_MAX_VARS) {
                drain[drain_count++] = v->path;
                queued = true;
            }
        }

        if (v->getter == NULL) {
            continue;
        }
        /* ttl 0 means "refresh on every tick" (time, for instance). */
        if (v->valid && v->ttl_ms > 0 && (now - v->last_update_ms) < v->ttl_ms) {
            continue;
        }
        char tmp[ES_VAR_VALUE_MAX];
        tmp[0] = '\0';
        if (v->getter(tmp, sizeof(tmp), v->ctx) != ESP_OK) {
            continue;
        }
        const bool changed = !v->valid || strcmp(v->value, tmp) != 0;
        strncpy(v->value, tmp, sizeof(v->value) - 1);
        v->value[sizeof(v->value) - 1] = '\0';
        v->valid = true;
        v->stale = false;
        v->last_update_ms = now;
        if (changed && !queued && drain_count < ES_MAX_VARS) {
            drain[drain_count++] = v->path;
        }
    }
    xSemaphoreGive(s_lock);

    for (uint16_t i = 0; i < drain_count; i++) {
        es_render_refresh_var(drain[i]);
    }
    if (drain_count > 0) {
        ESP_LOGD(TAG, "%u change(s) applied", (unsigned)drain_count);
    }
}

/* Mark every remote variable stale (connectivity lost) or fresh. */
void es_vars_mark_remote_stale(bool stale)
{
    if (!ensure_lock()) {
        return;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    for (uint16_t i = 0; i < s_var_count; i++) {
        if (s_vars[i].kind == ES_VAR_REMOTE) {
            s_vars[i].stale = stale;
        }
    }
    xSemaphoreGive(s_lock);
}

/* ------------------------------------------------------- built-in providers */

/*
 * French day/month names, unaccented: newlib in this image carries no locale
 * data, and the bundle compiler caps text to Latin-1 (`render.ts`), so the
 * panel's own labels are written the same way ("Rafraichir", "Derniere etape").
 */
static const char *const DAY_NAMES[7] = {
    "dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi",
};
static const char *const MONTH_NAMES[12] = {
    "janvier", "fevrier",  "mars",      "avril",   "mai",      "juin",
    "juillet", "aout",     "septembre", "octobre", "novembre", "decembre",
};

/*
 * SNTP sets the clock a second or two after the station is up; before that
 * `time()` is the 1970 epoch, which would paint "01:00 jeudi 1 janvier" on the
 * kitchen panel. Clock getters return an empty string until the date is past
 * this threshold instead.
 */
static bool clock_valid(time_t now)
{
    return now >= 1600000000; /* 2020-09-13 */
}

static esp_err_t get_time_hhmm(char *out, size_t size, void *ctx)
{
    (void)ctx;
    time_t    now = time(NULL);
    struct tm tm_now;
    if (!clock_valid(now)) {
        out[0] = '\0';
        return ESP_OK;
    }
    localtime_r(&now, &tm_now);
    snprintf(out, size, "%02d:%02d", tm_now.tm_hour, tm_now.tm_min);
    return ESP_OK;
}

static esp_err_t get_time_hhmmss(char *out, size_t size, void *ctx)
{
    (void)ctx;
    time_t    now = time(NULL);
    struct tm tm_now;
    if (!clock_valid(now)) {
        out[0] = '\0';
        return ESP_OK;
    }
    localtime_r(&now, &tm_now);
    snprintf(out, size, "%02d:%02d:%02d", tm_now.tm_hour, tm_now.tm_min, tm_now.tm_sec);
    return ESP_OK;
}

/* `samedi 30 novembre` — the line under the clock on the 3.5" panel. */
static esp_err_t get_time_date(char *out, size_t size, void *ctx)
{
    (void)ctx;
    time_t    now = time(NULL);
    struct tm tm_now;
    if (!clock_valid(now)) {
        out[0] = '\0';
        return ESP_OK;
    }
    localtime_r(&now, &tm_now);
    const int wday = (tm_now.tm_wday >= 0 && tm_now.tm_wday < 7) ? tm_now.tm_wday : 0;
    const int mon = (tm_now.tm_mon >= 0 && tm_now.tm_mon < 12) ? tm_now.tm_mon : 0;
    snprintf(out, size, "%s %d %s", DAY_NAMES[wday], tm_now.tm_mday, MONTH_NAMES[mon]);
    return ESP_OK;
}

static esp_err_t get_net_online(char *out, size_t size, void *ctx)
{
    (void)ctx;
    snprintf(out, size, "%s", echo_ha_is_connected() ? "1" : "0");
    return ESP_OK;
}

static esp_err_t get_temperature(char *out, size_t size, void *ctx)
{
    (void)ctx;
    snprintf(out, size, "%.1f", (double)s_last_temperature_milli_c / 1000.0);
    return ESP_OK;
}

static esp_err_t get_humidity(char *out, size_t size, void *ctx)
{
    (void)ctx;
    snprintf(out, size, "%.1f", (double)s_last_humidity_permille / 1000.0);
    return ESP_OK;
}

static esp_err_t get_display_main(char *out, size_t size, void *ctx)
{
    (void)ctx;
    snprintf(out, size, "%dx%d", ECHO_DISPLAY_MAIN_H_RES, ECHO_DISPLAY_MAIN_V_RES);
    return ESP_OK;
}

static esp_err_t get_display_aux(char *out, size_t size, void *ctx)
{
    (void)ctx;
    snprintf(out, size, "%dx%d", ECHO_DISPLAY_AUX_H_RES, ECHO_DISPLAY_AUX_V_RES);
    return ESP_OK;
}

static void temperature_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)id;
    const echo_temperature_t *t = (const echo_temperature_t *)data;
    if (t != NULL) {
        s_last_temperature_milli_c = t->milli_celsius;
        s_last_humidity_permille = t->humidity_permille;
    }
}

void es_vars_declare(const char *path, uint8_t kind, uint8_t type, uint32_t ttl_ms)
{
    if (path == NULL || !ensure_lock()) {
        return;
    }
    xSemaphoreTake(s_lock, portMAX_DELAY);
    es_var_t *v = find(path);
    if (v == NULL) {
        v = create(path);
    }
    if (v != NULL) {
        v->kind = kind;
        v->type = type;
        v->ttl_ms = ttl_ms;
        /* A declared local variable without a getter stays valid-but-empty so
         * a binding renders its placeholder instead of a stale value. */
    }
    xSemaphoreGive(s_lock);
}

void es_vars_register_builtins(void)
{
    echo_screen_var_register("core.time.hhmm", get_time_hhmm, NULL);
    echo_screen_var_register("core.time.hhmmss", get_time_hhmmss, NULL);
    echo_screen_var_register("core.time.date", get_time_date, NULL);
    echo_screen_var_register("core.net.online", get_net_online, NULL);
    echo_screen_var_register("core.sensors.temperature", get_temperature, NULL);
    echo_screen_var_register("core.sensors.humidity", get_humidity, NULL);
    echo_screen_var_register("core.display.main", get_display_main, NULL);
    echo_screen_var_register("core.display.aux", get_display_aux, NULL);

    echo_event_bus_subscribe(ECHO_EVT_TEMPERATURE, temperature_handler, NULL);
}
