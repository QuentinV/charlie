/*
 * PSRAM-first allocators; see echo_heap.h for why the bundle cannot live in
 * internal RAM.
 */

#include "echo_heap.h"

#include <stdlib.h>

#include "cJSON.h"
#include "esp_heap_caps.h"
#include "esp_log.h"

static const char *TAG = "echo_heap";

/* One warning is enough: a fallback means the UI model is back in the pool that
 * cannot hold it, and a line per node would bury the rest of the log. */
static bool s_warned_fallback;

static void warn_fallback(size_t size)
{
    if (!s_warned_fallback) {
        s_warned_fallback = true;
        ESP_LOGW(TAG, "PSRAM request of %u bytes failed, using internal RAM",
                 (unsigned)size);
    }
}

void *echo_malloc_psram(size_t size)
{
    if (size == 0) {
        return NULL;
    }
    void *p = heap_caps_malloc(size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (p == NULL) {
        warn_fallback(size);
        p = malloc(size);
    }
    return p;
}

void *echo_calloc_psram(size_t count, size_t size)
{
    if (count == 0 || size == 0) {
        return NULL;
    }
    void *p = heap_caps_calloc(count, size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (p == NULL) {
        warn_fallback(count * size);
        p = calloc(count, size);
    }
    return p;
}

void echo_free_psram(void *ptr)
{
    /* heap_caps_free() is the same function free() maps to: it looks up the
     * region that owns the block, so internal-RAM fallbacks are released too. */
    heap_caps_free(ptr);
}

/* ------------------------------------------------------------------ cJSON */

static void *json_malloc(size_t size)
{
    return echo_malloc_psram(size);
}

static void json_free(void *ptr)
{
    echo_free_psram(ptr);
}

void echo_json_prefer_psram(void)
{
    static bool installed;
    if (installed) {
        return;
    }
    installed = true;

    cJSON_Hooks hooks = {
        .malloc_fn = json_malloc,
        .free_fn = json_free,
    };
    cJSON_InitHooks(&hooks);
}