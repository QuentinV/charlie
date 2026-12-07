/*
 * Small REST client for the kitchen screen.
 *
 * One task owns every HTTP exchange with Charlie. It keeps the recipe library
 * fresh (GET /api/recipes) and the shopping list fresh (GET /api/shopping) and
 * forwards the two taps the panel issues (cook.open, cook.timer) to the cooking
 * skill (POST /api/cook/<id>/open and /timer). It never touches LVGL: results
 * go into the model through the es_data_*() setters, which the UI task picks up
 * on its next tick.
 *
 * Host and port come from echo_ha (the same server the WebSocket talks to);
 * the device identifies itself with the X-Echo-Mac header.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sdkconfig.h"

#include "cJSON.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"

#include "echo_ha.h"
#include "echo_screen_internal.h"

static const char *TAG = "es_rest";

#define ES_HTTP_BODY_MAX (32 * 1024)
#define ES_REQ_QUEUE     8

#define ES_API_PREFIX   "/api"
#define ES_ROUTE_RECIPES ES_API_PREFIX "/recipes"
#define ES_ROUTE_SHOPPING ES_API_PREFIX "/shopping"
#define ES_ROUTE_OPEN    ES_API_PREFIX "/cook/%s/open"
#define ES_ROUTE_TIMER   ES_API_PREFIX "/cook/%s/timer"

typedef struct {
    char  *body;
    size_t len;
    size_t cap;
    int    status;
} http_ctx_t;

typedef enum {
    ES_REQ_OPEN = 0, /*!< POST /cook/:id/open  {id}       */
    ES_REQ_TIMER,    /*!< POST /cook/:id/timer {ms,label} */
    ES_REQ_SHOPPING, /*!< re-read the shopping  */
    ES_REQ_REFRESH,  /*!< re-read the library   */
} es_req_kind_t;

typedef struct {
    es_req_kind_t kind;
    char          id[ES_ID_MAX];
    char          label[ES_LABEL_MAX];
    uint32_t      ms;
} es_req_t;

static TaskHandle_t      s_task;
static SemaphoreHandle_t s_wake;
static QueueHandle_t     s_queue;
static bool              s_running;
static bool              s_force_refresh = true;

/* --------------------------------------------------------------- HTTP layer */

static esp_err_t http_event(esp_http_client_event_t *evt)
{
    http_ctx_t *ctx = (http_ctx_t *)evt->user_data;
    if (ctx == NULL) {
        return ESP_OK;
    }
    switch (evt->event_id) {
    case HTTP_EVENT_ON_DATA:
        if (evt->data_len > 0) {
            size_t need = ctx->len + (size_t)evt->data_len + 1;
            if (need > ctx->cap) {
                size_t ncap = ctx->cap ? ctx->cap * 2 : 4096;
                while (ncap < need) {
                    ncap *= 2;
                }
                if (ncap > ES_HTTP_BODY_MAX) {
                    ncap = ES_HTTP_BODY_MAX;
                }
                if (ncap < need) {
                    return ESP_FAIL;
                }
                char *nb = (char *)realloc(ctx->body, ncap);
                if (nb == NULL) {
                    return ESP_FAIL;
                }
                ctx->body = nb;
                ctx->cap = ncap;
            }
            memcpy(ctx->body + ctx->len, evt->data, (size_t)evt->data_len);
            ctx->len += (size_t)evt->data_len;
            ctx->body[ctx->len] = '\0';
        }
        break;
    case HTTP_EVENT_ON_FINISH:
        if (evt->client != NULL) {
            ctx->status = esp_http_client_get_status_code(evt->client);
        }
        break;
    default:
        break;
    }
    return ESP_OK;
}

/** Dashed device id used in the Charlie routes (`aa-bb-cc-dd-ee-ff`). */
static void device_id(char *out, size_t size)
{
    const char *mac = echo_ha_mac();
    size_t      j = 0;
    for (size_t i = 0; mac != NULL && mac[i] != '\0' && j + 1 < size; i++) {
        out[j++] = mac[i] == ':' ? '-' : mac[i];
    }
    out[j] = '\0';
}

static esp_err_t http_perform(esp_http_client_method_t method, const char *path,
                              const char *post_body, http_ctx_t *ctx)
{
    char     ip[64] = {0};
    uint16_t port = 0;
    if (echo_ha_get_server(ip, sizeof(ip), &port) != ESP_OK || ip[0] == '\0') {
        return ESP_ERR_INVALID_STATE;
    }

    size_t need = strlen(ip) + 7 /* http:// */ + 6 /* :9300 */ + strlen(path) + 1;
    char  *url = (char *)malloc(need);
    if (url == NULL) {
        return ESP_ERR_NO_MEM;
    }
    snprintf(url, need, "http://%s:%u%s", ip, (unsigned)CONFIG_ECHO_SCREEN_HTTP_PORT, path);

    esp_http_client_config_t cfg = {
        .url = url,
        .method = method,
        .timeout_ms = 10000,
        .event_handler = http_event,
        .buffer_size = 2048,
        .buffer_size_tx = 2048,
        .user_data = ctx,
    };

    esp_http_client_handle_t client = esp_http_client_init(&cfg);
    if (client == NULL) {
        free(url);
        return ESP_FAIL;
    }

    const char *mac = echo_ha_mac();
    if (mac != NULL && mac[0] != '\0') {
        esp_http_client_set_header(client, "X-Echo-Mac", mac);
    }
    if (post_body != NULL) {
        esp_http_client_set_header(client, "Content-Type", "application/json");
        esp_http_client_set_post_field(client, post_body, (int)strlen(post_body));
    }

    esp_err_t err = esp_http_client_perform(client);
    if (ctx->status == 0) {
        ctx->status = esp_http_client_get_status_code(client);
    }
    esp_http_client_cleanup(client);
    free(url);
    return err;
}

/* --------------------------------------------------------------- requests */

static void fetch_recipes(void)
{
    char path[64];
    snprintf(path, sizeof(path), ES_ROUTE_RECIPES "?limit=%d",
             (int)CONFIG_ECHO_SCREEN_RECIPES_LIMIT);

    http_ctx_t ctx = {0};
    esp_err_t  err = http_perform(HTTP_METHOD_GET, path, NULL, &ctx);
    if (err != ESP_OK || ctx.status != 200 || ctx.body == NULL) {
        ESP_LOGD(TAG, "recipes fetch: %s (HTTP %d)", esp_err_to_name(err), ctx.status);
        free(ctx.body);
        return;
    }

    cJSON *root = cJSON_Parse(ctx.body);
    free(ctx.body);
    if (root == NULL) {
        return;
    }
    const cJSON *list = cJSON_GetObjectItemCaseSensitive(root, "recipes");
    if (!cJSON_IsArray(list)) {
        cJSON_Delete(root);
        return;
    }

    es_recipe_t  out[ES_RECIPE_MAX];
    int          n = 0;
    const cJSON *item = NULL;
    cJSON_ArrayForEach(item, list) {
        if (n >= ES_RECIPE_MAX) {
            break;
        }
        if (!cJSON_IsObject(item)) {
            continue;
        }
        memset(&out[n], 0, sizeof(out[n]));
        const cJSON *id = cJSON_GetObjectItemCaseSensitive(item, "id");
        const cJSON *title = cJSON_GetObjectItemCaseSensitive(item, "title");
        const cJSON *recipe = cJSON_GetObjectItemCaseSensitive(item, "recipe");
        const cJSON *nested =
            cJSON_IsObject(recipe) ? cJSON_GetObjectItemCaseSensitive(recipe, "title") : NULL;
        const cJSON *summary = cJSON_GetObjectItemCaseSensitive(item, "summary");
        if (cJSON_IsString(id)) {
            snprintf(out[n].id, sizeof(out[n].id), "%s", id->valuestring);
        }
        const cJSON *t =
            cJSON_IsString(title) ? title : (cJSON_IsString(nested) ? nested : NULL);
        if (t != NULL) {
            snprintf(out[n].title, sizeof(out[n].title), "%s", t->valuestring);
        }
        if (cJSON_IsString(summary)) {
            snprintf(out[n].summary, sizeof(out[n].summary), "%s", summary->valuestring);
        }
        if (out[n].id[0] != '\0') {
            n++;
        }
    }
    cJSON_Delete(root);

    es_data_recipes_set(out, n);
    ESP_LOGI(TAG, "recipes: %d", n);
}

/* --------------------------------------------------------------- shopping */

static void shop_qty(const cJSON *quantity, const cJSON *unit, char *out, size_t size)
{
    char num[16] = {0};
    if (cJSON_IsNumber(quantity)) {
        double q = quantity->valuedouble;
        double rounded = (double)((long)(q + (q < 0 ? -0.5 : 0.5)));
        if (q == rounded) {
            snprintf(num, sizeof(num), "%ld", (long)rounded);
        } else {
            snprintf(num, sizeof(num), "%.1f", q);
            for (char *p = num; *p != '\0'; p++) {
                if (*p == '.') {
                    *p = ',';
                }
            }
        }
    }
    if (cJSON_IsString(unit) && unit->valuestring != NULL && unit->valuestring[0] != '\0') {
        if (num[0] != '\0') {
            snprintf(out, size, "%s %s", num, unit->valuestring);
        } else {
            snprintf(out, size, "%s", unit->valuestring);
        }
    } else {
        snprintf(out, size, "%s", num);
    }
}

static void fetch_shopping(void)
{
    http_ctx_t ctx = {0};
    esp_err_t  err = http_perform(HTTP_METHOD_GET, ES_ROUTE_SHOPPING, NULL, &ctx);
    if (err != ESP_OK || ctx.status != 200 || ctx.body == NULL) {
        ESP_LOGD(TAG, "shopping fetch: %s (HTTP %d)", esp_err_to_name(err), ctx.status);
        free(ctx.body);
        return;
    }

    cJSON *root = cJSON_Parse(ctx.body);
    free(ctx.body);
    if (root == NULL) {
        return;
    }
    const cJSON *list = cJSON_GetObjectItemCaseSensitive(root, "list");
    const cJSON *items = cJSON_IsObject(list) ? cJSON_GetObjectItemCaseSensitive(list, "items") : NULL;
    if (!cJSON_IsArray(items)) {
        cJSON_Delete(root);
        return;
    }

    es_shop_item_t out[ES_SHOP_MAX];
    int n = 0;
    const cJSON *item = NULL;
    cJSON_ArrayForEach(item, items) {
        if (n >= ES_SHOP_MAX || n >= CONFIG_ECHO_SCREEN_SHOPPING_LIMIT) {
            break;
        }
        if (!cJSON_IsObject(item)) {
            continue;
        }
        const cJSON *name = cJSON_GetObjectItemCaseSensitive(item, "name");
        if (!cJSON_IsString(name) || name->valuestring == NULL || name->valuestring[0] == '\0') {
            continue;
        }
        memset(&out[n], 0, sizeof(out[n]));
        snprintf(out[n].name, sizeof(out[n].name), "%s", name->valuestring);
        shop_qty(cJSON_GetObjectItemCaseSensitive(item, "quantity"),
                 cJSON_GetObjectItemCaseSensitive(item, "unit"),
                 out[n].qty, sizeof(out[n].qty));
        const cJSON *status = cJSON_GetObjectItemCaseSensitive(item, "status");
        out[n].taken = cJSON_IsString(status) && strcmp(status->valuestring, "taken") == 0;
        n++;
    }
    cJSON_Delete(root);

    es_data_shopping_set(out, n);
    ESP_LOGI(TAG, "shopping: %d", n);
}

static void post_json(const char *path, const char *body)
{
    http_ctx_t ctx = {0};
    esp_err_t  err = http_perform(HTTP_METHOD_POST, path, body, &ctx);
    if (err != ESP_OK || ctx.status < 200 || ctx.status >= 300) {
        ESP_LOGW(TAG, "POST %s not delivered (HTTP %d)", path, ctx.status);
    } else {
        ESP_LOGI(TAG, "POST %s ok", path);
    }
    free(ctx.body);
}

/* ------------------------------------------------------------------- task */

static void rest_task(void *arg)
{
    (void)arg;
    bool pending_recipes = false; /* set by a page entry, "Rafraichir" or an open */

    while (true) {
        es_req_t req;
        bool do_shopping = false;
        while (xQueueReceive(s_queue, &req, 0) == pdTRUE) {
            switch (req.kind) {
            case ES_REQ_OPEN: {
                char id[32];
                device_id(id, sizeof(id));

                char path[96];
                snprintf(path, sizeof(path), ES_ROUTE_OPEN, id);

                char body[ES_ID_MAX + 16];
                snprintf(body, sizeof(body), "{\"id\":\"%s\"}", req.id);

                post_json(path, body);
                pending_recipes = true; /* the library may have gained a session */
                break;
            }
            case ES_REQ_TIMER: {
                char id[32];
                device_id(id, sizeof(id));

                char path[96];
                snprintf(path, sizeof(path), ES_ROUTE_TIMER, id);

                char body[ES_LABEL_MAX + 48];
                snprintf(body, sizeof(body), "{\"ms\":%u,\"label\":\"%s\"}", (unsigned)req.ms,
                         req.label);

                post_json(path, body);
                break;
            }
            case ES_REQ_SHOPPING:
                do_shopping = true;
                break;
            case ES_REQ_REFRESH:
            default:
                pending_recipes = true;
                break;
            }
        }

        if (echo_ha_is_connected()) {
            if (do_shopping) {
                fetch_shopping();
            }
            if (pending_recipes) {
                fetch_recipes();
                pending_recipes = false;
            }
        }

        uint32_t wait = (uint32_t)CONFIG_ECHO_SCREEN_DATA_REFRESH_MS;
        if (wait < 1000u) {
            wait = 1000u;
        }
        /* A wake carries a request; a timeout is only a safety re-check now —
         * the recipe library is fetched when its page is opened (or on
         * "Rafraichir"), not on a timer. */
        (void)xSemaphoreTake(s_wake, pdMS_TO_TICKS(wait));
    }
}

/* -------------------------------------------------------------------- API */

esp_err_t es_data_open_recipe(const char *id)
{
    if (id == NULL || s_queue == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    es_req_t req = {};
    req.kind = ES_REQ_OPEN;
    snprintf(req.id, sizeof(req.id), "%s", id);
    if (xQueueSend(s_queue, &req, 0) != pdTRUE) {
        return ESP_ERR_TIMEOUT;
    }
    es_rest_wake();
    return ESP_OK;
}

esp_err_t es_data_start_timer(uint32_t ms, const char *label)
{
    if (s_queue == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    es_req_t req = {};
    req.kind = ES_REQ_TIMER;
    req.ms = ms;
    /* Sanitise the label: it is embedded in a JSON string. */
    const char *src = label != NULL ? label : "";
    size_t      j = 0;
    for (size_t i = 0; src[i] != '\0' && j + 1 < sizeof(req.label); i++) {
        char c = src[i];
        req.label[j++] = (c == '"' || c == '\\') ? ' ' : c;
    }
    req.label[j] = '\0';
    if (xQueueSend(s_queue, &req, 0) != pdTRUE) {
        return ESP_ERR_TIMEOUT;
    }
    es_rest_wake();
    return ESP_OK;
}

esp_err_t es_data_recipes_refresh(void)
{
    if (s_queue == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    es_req_t req = {};
    req.kind = ES_REQ_REFRESH;
    if (xQueueSend(s_queue, &req, 0) != pdTRUE) {
        return ESP_ERR_TIMEOUT;
    }
    es_rest_wake();
    return ESP_OK;
}

esp_err_t es_data_shopping_refresh(void)
{
    if (s_queue == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    es_req_t req = {};
    req.kind = ES_REQ_SHOPPING;
    if (xQueueSend(s_queue, &req, 0) != pdTRUE) {
        return ESP_ERR_TIMEOUT;
    }
    es_rest_wake();
    return ESP_OK;
}

esp_err_t es_rest_start(void)
{
    if (s_running) {
        return ESP_OK;
    }
    s_wake = xSemaphoreCreateBinary();
    s_queue = xQueueCreate(ES_REQ_QUEUE, sizeof(es_req_t));
    if (s_wake == NULL || s_queue == NULL) {
        return ESP_ERR_NO_MEM;
    }
    if (xTaskCreate(rest_task, "echo_rest", 6144, NULL, 3, &s_task) != pdPASS) {
        s_task = NULL;
        return ESP_ERR_NO_MEM;
    }
    s_running = true;
    ESP_LOGI(TAG, "REST task up (refresh %d ms)", (int)CONFIG_ECHO_SCREEN_DATA_REFRESH_MS);
    return ESP_OK;
}

void es_rest_wake(void)
{
    if (s_wake != NULL) {
        xSemaphoreGive(s_wake);
    }
}
