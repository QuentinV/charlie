/*
 * echo_ota — over-the-air firmware update (see echo_ota.h).
 *
 * The transfer runs on a dedicated task because esp_https_ota() blocks for the
 * whole download (seconds to minutes) and the WebSocket task must stay
 * responsive. The request arrives as ECHO_EVT_OTA_REQUESTED, posted by echo_ha
 * from its non-blocking command handler.
 */
#include "echo_ota.h"

#include "sdkconfig.h"

#if !CONFIG_ECHO_OTA_ENABLED

/* Feature off: keep the symbols so the rest of the build links unchanged. */
esp_err_t echo_ota_init(void)
{
    return ESP_OK;
}
esp_err_t echo_ota_start(const char *url)
{
    (void)url;
    return ESP_ERR_NOT_SUPPORTED;
}
bool echo_ota_in_progress(void)
{
    return false;
}
void echo_ota_confirm_boot(void) {}

#else  /* CONFIG_ECHO_OTA_ENABLED */

#include <stdio.h>
#include <string.h>

#include "esp_http_client.h"
#include "esp_https_ota.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "echo_events.h"
#include "echo_ha.h"

static const char *TAG = "echo_ota";

namespace {

/** URL of the update to fetch. Copied out of the request before the task starts,
 *  so the caller may pass a temporary. */
char s_url[192] = {};

/** Single-flight guard: a second request while one is running is refused. */
volatile bool s_in_progress = false;

void post_error(esp_err_t code)
{
    echo_error_t evt = {};
    evt.code = code;
    evt.component = "echo_ota";
    echo_event_bus_post(ECHO_EVT_ERROR, &evt, sizeof(evt));
}

/** esp_https_ota() worker: download + flash, reboot on success. */
void ota_task(void *arg)
{
    (void)arg;
    ESP_LOGI(TAG, "downloading %s", s_url);

    esp_http_client_config_t http = {};
    http.url = s_url;
    http.timeout_ms = CONFIG_ECHO_OTA_HTTP_TIMEOUT_MS;
    http.keep_alive_enable = true;

    esp_https_ota_config_t ota = {};
    ota.http_config = &http;

    esp_err_t err = esp_https_ota(&ota);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "update failed: %s", esp_err_to_name(err));
        post_error(err);
        s_in_progress = false;
        vTaskDelete(nullptr);
        return;
    }

    ESP_LOGI(TAG, "update written, rebooting in %d ms",
             CONFIG_ECHO_OTA_REBOOT_DELAY_MS);
    /* Give the log line a moment to drain before the reset cuts the UART. */
    vTaskDelay(pdMS_TO_TICKS(CONFIG_ECHO_OTA_REBOOT_DELAY_MS));
    esp_restart();
}

/** Build the update URL for this device type from the active Charlie server. */
esp_err_t start_from_server(void)
{
    char host[64] = {};
    uint16_t ws_port = 0;
    /* The port the WebSocket uses is irrelevant here: the firmware is served by
     * the HTTP API, on ECHO_OTA_HTTP_PORT. */
    esp_err_t err = echo_ha_get_server(host, sizeof(host), &ws_port);
    (void)ws_port;
    if (err != ESP_OK || host[0] == '\0') {
        ESP_LOGW(TAG, "no Charlie server configured, cannot update");
        return ESP_ERR_INVALID_STATE;
    }

    char url[sizeof(s_url)];
    snprintf(url, sizeof(url), ECHO_OTA_URL_FORMAT, host,
             (unsigned)CONFIG_ECHO_OTA_HTTP_PORT, ECHO_HA_DEVICE_TYPE);
    return echo_ota_start(url);
}

void on_ota_requested(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)id;
    (void)data;
    esp_err_t err = start_from_server();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "OTA request ignored: %s", esp_err_to_name(err));
    }
}

}  // namespace

esp_err_t echo_ota_init(void)
{
    return echo_event_bus_subscribe(ECHO_EVT_OTA_REQUESTED, on_ota_requested,
                                    nullptr);
}

esp_err_t echo_ota_start(const char *url)
{
    if (url == nullptr || url[0] == '\0') {
        return ESP_ERR_INVALID_ARG;
    }
    if (s_in_progress) {
        ESP_LOGW(TAG, "an update is already in progress");
        return ESP_ERR_INVALID_STATE;
    }

    strlcpy(s_url, url, sizeof(s_url));
    s_in_progress = true;

    if (xTaskCreate(ota_task, "echo_ota", CONFIG_ECHO_OTA_TASK_STACK, nullptr,
                    CONFIG_ECHO_OTA_TASK_PRIO, nullptr) != pdPASS) {
        s_in_progress = false;
        ESP_LOGE(TAG, "could not start the OTA task");
        post_error(ESP_ERR_NO_MEM);
        return ESP_ERR_NO_MEM;
    }
    return ESP_OK;
}

bool echo_ota_in_progress(void)
{
    return s_in_progress;
}

void echo_ota_confirm_boot(void)
{
#if CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE
    const esp_partition_t *running = esp_ota_get_running_partition();
    esp_ota_img_states_t state = ESP_OTA_IMG_UNDEFINED;
    if (running == nullptr ||
        esp_ota_get_state_partition(running, &state) != ESP_OK) {
        return;
    }
    if (state != ESP_OTA_IMG_PENDING_VERIFY) {
        return;  /* a directly flashed image, or one already confirmed */
    }
    esp_err_t err = esp_ota_mark_app_valid_cancel_rollback();
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "running image confirmed, rollback cancelled");
    } else {
        ESP_LOGW(TAG, "could not confirm the running image: %s",
                 esp_err_to_name(err));
    }
#endif /* CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE */
}

#endif /* CONFIG_ECHO_OTA_ENABLED */
