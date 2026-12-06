/*
 * Echo-Cook Wi-Fi station — hosted (esp_wifi_remote -> esp_hosted -> C6/SDIO).
 *
 * Flow:
 *   echo_wifi_init()   netif + esp_wifi_init() + handlers   (talks to the C6)
 *   echo_wifi_start()  set_mode/set_config/start            (STA_START -> connect)
 *   handler            STA_DISCONNECTED -> one-shot retry timer -> esp_wifi_connect()
 *                      IP_EVENT_STA_GOT_IP -> publish ECHO_EVT_NET_STATUS
 *
 * Event handlers run on the default event loop task, so the reconnect delay is
 * armed with esp_timer instead of vTaskDelay(). Blocking there would stall every
 * other subscriber (UI redraws, HA client) as well.
 */
#include "echo_wifi.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "esp_event.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_netif_sntp.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs.h"
#include "sdkconfig.h"

#include "echo_events.h"

/* ESP-Hosted transport bring-up (esp_hosted_init), declared here instead of
 * including <esp_hosted.h>: that header pulls in esp_hosted_config.h, which
 * needs the SDMMC host driver headers this component does not otherwise depend
 * on. The symbol lives in the esp_hosted archive, linked transitively through
 * esp_wifi_remote (see the PRIV_REQUIRES entry). */
extern "C" esp_err_t esp_hosted_init(void);

static const char *TAG = "echo_wifi";

namespace {

esp_netif_t       *s_netif = nullptr;     /*!< Station interface.                 */
esp_netif_t       *s_ap_netif = nullptr;  /*!< Setup SoftAP (configuration mode). */
esp_timer_handle_t s_retry_timer = nullptr;
bool               s_inited = false;
bool               s_started = false;
volatile bool      s_connected = false;
volatile bool      s_config_mode = false; /*!< Setup SoftAP is running.           */
volatile int32_t   s_retries = 0;
volatile int8_t    s_rssi = 0;
char               s_ip[16] = "0.0.0.0";
char               s_ap_ip[16] = CONFIG_ECHO_WIFI_AP_IP;

/* Credentials resolved at init: NVS first (written by the setup portal), then
 * the build-time Kconfig value. */
char               s_ssid[33] = {0};
char               s_password[65] = {0};

/** 0 means "retry forever" (Kconfig default). */
constexpr int32_t kMaxRetry = CONFIG_ECHO_WIFI_MAX_RETRY;

/** Failed associations before the setup AP replaces the station (0 = never). */
constexpr int32_t kConfigApAfterRetries = CONFIG_ECHO_WIFI_CONFIG_AP_AFTER_RETRIES;

/* Defined further down; declared here so schedule_retry() can switch to the
 * setup AP without blocking the event-loop task. */
esp_err_t start_config_ap(void);

/** SNTP is started at most once, when the station first obtains an IP address. */
bool s_sntp_started = false;

/* Epoch below which the clock is treated as "not synced" (2020-09-13). */
constexpr time_t kTimeValidEpoch = 1600000000;

/* ---- Credentials (NVS, written by echo_provision) ------------------------ */

constexpr const char *kNvsNamespace = "echo_wifi";
constexpr const char *kNvsKeySsid = "ssid";
constexpr const char *kNvsKeyPassword = "password";

esp_err_t nvs_store(const char *key, const char *value)
{
    nvs_handle_t handle;
    esp_err_t err = nvs_open(kNvsNamespace, NVS_READWRITE, &handle);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_set_str(handle, key, value);
    if (err == ESP_OK) {
        err = nvs_commit(handle);
    }
    nvs_close(handle);
    return err;
}

esp_err_t nvs_load(const char *key, char *buf, size_t size)
{
    nvs_handle_t handle;
    esp_err_t err = nvs_open(kNvsNamespace, NVS_READONLY, &handle);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_get_str(handle, key, buf, &size);
    nvs_close(handle);
    return err;
}

/* Credentials come only from NVS (written by the setup portal); there is no
 * build-time fallback. An empty SSID puts the station into configuration mode. */
void load_credentials(void)
{
    char buf[65];
    s_ssid[0] = '\0';
    s_password[0] = '\0';

    if (nvs_load(kNvsKeySsid, buf, sizeof(buf)) == ESP_OK) {
        strlcpy(s_ssid, buf, sizeof(s_ssid));
    }
    if (nvs_load(kNvsKeyPassword, buf, sizeof(buf)) == ESP_OK) {
        strlcpy(s_password, buf, sizeof(s_password));
    }

    /* Never log the password itself. The length plus a couple of flags is enough
     * to catch an empty value or one the setup portal stored percent-encoded
     * (see echo_provision's url_decode()); both look like a wrong password. */
    ESP_LOGI(TAG, "credentials: ssid \"%s\" (%u chars), password %u chars "
                  "(percent=%d plus=%d)",
             s_ssid[0] != '\0' ? s_ssid : "(none)", (unsigned)strlen(s_ssid),
             (unsigned)strlen(s_password),
             (int)(strchr(s_password, '%') != nullptr),
             (int)(strchr(s_password, '+') != nullptr));
}

void start_sntp()
{
#if CONFIG_ECHO_WIFI_NTP_ENABLED
    if (s_sntp_started) {
        return;
    }
    /* TZ must be applied before the first localtime_r() so the UI shows local
     * time instead of UTC. */
    setenv("TZ", CONFIG_ECHO_WIFI_TZ, 1);
    tzset();

    esp_sntp_config_t cfg = ESP_NETIF_SNTP_DEFAULT_CONFIG(CONFIG_ECHO_WIFI_NTP_SERVER);
    esp_err_t err = esp_netif_sntp_init(&cfg);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "SNTP init failed: %s", esp_err_to_name(err));
        return;
    }
    s_sntp_started = true;
    ESP_LOGI(TAG, "SNTP started (server \"%s\", tz \"%s\")",
             CONFIG_ECHO_WIFI_NTP_SERVER, CONFIG_ECHO_WIFI_TZ);
#endif
}

void publish_status(bool connected)
{
    echo_net_status_t status = {};
    status.connected = connected;
    status.rssi = s_rssi;
    esp_err_t err = echo_event_bus_post(ECHO_EVT_NET_STATUS, &status, sizeof(status));
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "could not publish net status: %s", esp_err_to_name(err));
    }
}

void publish_error(esp_err_t code)
{
    echo_error_t evt = {};
    evt.code = code;
    evt.component = "echo_wifi";
    echo_event_bus_post(ECHO_EVT_ERROR, &evt, sizeof(evt));
}

/* Tell the UI (echo_ui / echo_provision) whether the setup AP is up. */
void publish_config_mode(bool active)
{
    echo_wifi_config_t evt = {};
    evt.active = active;
    if (active) {
        strlcpy(evt.ap_ssid, CONFIG_ECHO_WIFI_CONFIG_AP_SSID, sizeof(evt.ap_ssid));
        strlcpy(evt.ap_ip, s_ap_ip, sizeof(evt.ap_ip));
    }
    esp_err_t err = echo_event_bus_post(ECHO_EVT_WIFI_CONFIG_MODE, &evt, sizeof(evt));
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "could not publish config mode: %s", esp_err_to_name(err));
    }
}

void refresh_rssi(void)
{
    wifi_ap_record_t ap = {};
    if (esp_wifi_sta_get_ap_info(&ap) == ESP_OK) {
        s_rssi = ap.rssi;
    }
}

void retry_cb(void *arg)
{
    (void)arg;
    if (!s_started || s_connected || s_config_mode) {
        return;
    }
    ESP_LOGI(TAG, "reconnect attempt %ld", (long)(s_retries + 1));
    esp_err_t err = esp_wifi_connect();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "esp_wifi_connect: %s", esp_err_to_name(err));
    }
}

void schedule_retry(void)
{
    if (!s_started || s_config_mode) {
        return;
    }
#if CONFIG_ECHO_WIFI_CONFIG_AP_ENABLED
    /* The stored network is not coming back: switch to the setup AP so the user
     * can re-enter credentials instead of retrying a wrong SSID forever. The
     * mode switch is handed to a helper task because this runs on the event
     * loop, which must not block. */
    if (kConfigApAfterRetries > 0 && s_retries >= kConfigApAfterRetries) {
        ESP_LOGW(TAG, "unreachable after %ld attempts: starting configuration AP",
                 (long)s_retries);
        if (xTaskCreate([](void *) {
                (void)start_config_ap();
                vTaskDelete(nullptr);
            }, "wifi_config_ap", 4096, nullptr, 3, nullptr) != pdPASS) {
            ESP_LOGE(TAG, "could not start the configuration AP helper");
        }
        return;
    }
#endif
    if (kMaxRetry > 0 && s_retries >= kMaxRetry) {
        ESP_LOGE(TAG, "giving up after %ld attempts (menuconfig -> echo_wifi)",
                 (long)s_retries);
        publish_error(ESP_FAIL);
        return;
    }
    /* Not ++: C++20 deprecates incrementing a volatile-qualified scalar. */
    s_retries = s_retries + 1;
    if (s_retry_timer != nullptr) {
        esp_timer_stop(s_retry_timer);  /* harmless when not armed */
        esp_timer_start_once(s_retry_timer,
                             (uint64_t)CONFIG_ECHO_WIFI_RETRY_DELAY_MS * 1000ULL);
    }
}

/* Human-readable names for the disconnect reasons we actually see, so the log
 * tells a wrong password from an RF/association problem at a glance. */
const char *disconnect_reason_name(uint8_t reason)
{
    switch (reason) {
    case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT:
        return "4-way handshake timeout (wrong password or security mismatch)";
    case WIFI_REASON_HANDSHAKE_TIMEOUT:
        return "handshake timeout";
    case WIFI_REASON_CONNECTION_FAIL:
        return "connection failed";
    case WIFI_REASON_NO_AP_FOUND:
        return "AP not found";
    case WIFI_REASON_AUTH_FAIL:
        return "authentication failed";
    case WIFI_REASON_ASSOC_FAIL:
        return "association failed";
    case WIFI_REASON_NOT_AUTHED:
        return "not authenticated";
    case WIFI_REASON_NO_AP_FOUND_W_COMPATIBLE_SECURITY:
        return "no AP with a compatible security mode";
    case WIFI_REASON_NO_AP_FOUND_IN_AUTHMODE_THRESHOLD:
        return "no AP within the auth-mode threshold";
    case WIFI_REASON_NO_AP_FOUND_IN_RSSI_THRESHOLD:
        return "no AP within the RSSI threshold";
    default:
        return "other";
    }
}

void wifi_event_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;

    if (base == WIFI_EVENT) {
        switch (id) {
        case WIFI_EVENT_STA_START:
            /* The configuration AP path drives its own start; do not join here. */
            if (s_config_mode) {
                break;
            }
            ESP_LOGI(TAG, "station started, connecting to \"%s\"", echo_wifi_ssid());
            esp_wifi_connect();
            break;
        case WIFI_EVENT_AP_START:
            ESP_LOGI(TAG, "setup AP \"%s\" up at %s", CONFIG_ECHO_WIFI_CONFIG_AP_SSID,
                     s_ap_ip);
            break;
        case WIFI_EVENT_AP_STACONNECTED:
            ESP_LOGI(TAG, "client joined the setup AP");
            break;
        case WIFI_EVENT_STA_CONNECTED: {
            const wifi_event_sta_connected_t *evt =
                static_cast<const wifi_event_sta_connected_t *>(data);
            ESP_LOGI(TAG, "associated with \"%.*s\" (channel %u)",
                     evt ? (int)strnlen((const char *)evt->ssid, sizeof(evt->ssid)) : 0,
                     evt ? (const char *)evt->ssid : "",
                     evt ? (unsigned)evt->channel : 0u);
            /* Report what the AP actually negotiated: the auth mode and ciphers
             * separate a security mismatch from an RF/association problem. */
            wifi_ap_record_t ap = {};
            if (esp_wifi_sta_get_ap_info(&ap) == ESP_OK) {
                ESP_LOGI(TAG, "AP: authmode %d, pairwise cipher %d, group cipher %d, "
                              "rssi %d",
                         (int)ap.authmode, (int)ap.pairwise_cipher,
                         (int)ap.group_cipher, (int)ap.rssi);
            }
            break;
        }
        case WIFI_EVENT_STA_DISCONNECTED: {
            const wifi_event_sta_disconnected_t *evt =
                static_cast<const wifi_event_sta_disconnected_t *>(data);
            bool was_connected = s_connected;
            s_connected = false;
            strlcpy(s_ip, "0.0.0.0", sizeof(s_ip));
            ESP_LOGW(TAG, "disconnected (reason %d: %s)%s",
                     evt ? (int)evt->reason : -1,
                     evt ? disconnect_reason_name(evt->reason) : "?",
                     was_connected ? "" : ", still offline");
            publish_status(false);
            schedule_retry();
            break;
        }
        default:
            break;
        }
        return;
    }

    if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        const ip_event_got_ip_t *evt = static_cast<const ip_event_got_ip_t *>(data);
        if (evt != nullptr) {
            esp_ip4addr_ntoa(&evt->ip_info.ip, s_ip, sizeof(s_ip));
        }
        refresh_rssi();
        s_connected = true;
        s_retries = 0;
        if (s_retry_timer != nullptr) {
            esp_timer_stop(s_retry_timer);
        }
        ESP_LOGI(TAG, "got IP %s (rssi %d)", s_ip, (int)s_rssi);
        publish_status(true);
        start_sntp();
    }
}

/* Bring up the setup SoftAP (configuration mode). Safe to call whether or not
 * the station is already started: the radio is stopped first for a clean mode
 * switch. Idempotent while the AP is already up. */
esp_err_t start_config_ap(void)
{
#if !CONFIG_ECHO_WIFI_CONFIG_AP_ENABLED
    ESP_LOGE(TAG, "configuration AP is disabled in Kconfig");
    return ESP_ERR_INVALID_STATE;
#else
    if (s_config_mode) {
        return ESP_OK;
    }

    if (s_ap_netif == nullptr) {
        s_ap_netif = esp_netif_create_default_wifi_ap();
        if (s_ap_netif == nullptr) {
            ESP_LOGE(TAG, "esp_netif_create_default_wifi_ap failed");
            return ESP_FAIL;
        }
        /* Pin the AP address so the on-screen instructions are always right. */
        esp_netif_ip_info_t ip_info = {};
        if (esp_netif_str_to_ip4(CONFIG_ECHO_WIFI_AP_IP, &ip_info.ip) == ESP_OK) {
            ip_info.gw = ip_info.ip;
            esp_netif_str_to_ip4("255.255.255.0", &ip_info.netmask);
            esp_netif_dhcps_stop(s_ap_netif);
            esp_netif_set_ip_info(s_ap_netif, &ip_info);
            esp_netif_dhcps_start(s_ap_netif);
        }
    }

    wifi_config_t ap = {};
    const char *ap_ssid = CONFIG_ECHO_WIFI_CONFIG_AP_SSID;
    const char *ap_pass = CONFIG_ECHO_WIFI_CONFIG_AP_PASSWORD;
    strlcpy((char *)ap.ap.ssid, ap_ssid, sizeof(ap.ap.ssid));
    /* Length is measured on the copied buffer, not the literal: strnlen() on the
     * short literal with a 32-byte bound trips -Wstringop-overread. */
    ap.ap.ssid_len = (uint8_t)strnlen((const char *)ap.ap.ssid, sizeof(ap.ap.ssid));
    strlcpy((char *)ap.ap.password, ap_pass, sizeof(ap.ap.password));
    ap.ap.channel = CONFIG_ECHO_WIFI_CONFIG_AP_CHANNEL;
    ap.ap.max_connection = 4;
    /* A password shorter than 8 characters cannot be WPA2: fall back to open. */
    if (ap_pass[0] != '\0' && strlen(ap_pass) >= 8) {
        ap.ap.authmode = WIFI_AUTH_WPA2_PSK;
    } else {
        ap.ap.authmode = WIFI_AUTH_OPEN;
        if (ap_pass[0] != '\0') {
            ESP_LOGW(TAG, "setup AP password too short for WPA2, using an open AP");
        }
    }

    /* Clean switch: the station may be started and retrying. */
    if (s_started) {
        esp_wifi_stop();
        s_started = false;
    }

    esp_err_t err = esp_wifi_set_mode(WIFI_MODE_AP);
    if (err == ESP_OK) {
        err = esp_wifi_set_config(WIFI_IF_AP, &ap);
    }
    if (err == ESP_OK) {
        err = esp_wifi_start();
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "setup AP start failed: %s", esp_err_to_name(err));
        publish_error(err);
        return err;
    }

    s_connected = false;
    s_started = true;
    s_config_mode = true;
    strlcpy(s_ip, "0.0.0.0", sizeof(s_ip));

    esp_netif_ip_info_t ip_now = {};
    if (s_ap_netif != nullptr && esp_netif_get_ip_info(s_ap_netif, &ip_now) == ESP_OK &&
        ip_now.ip.addr != 0) {
        esp_ip4addr_ntoa(&ip_now.ip, s_ap_ip, sizeof(s_ap_ip));
    } else {
        strlcpy(s_ap_ip, CONFIG_ECHO_WIFI_AP_IP, sizeof(s_ap_ip));
    }

    ESP_LOGI(TAG, "configuration mode: join \"%s\" and open http://%s/",
             ap_ssid, s_ap_ip);
    publish_config_mode(true);
    return ESP_OK;
#endif
}

}  // namespace

esp_err_t echo_wifi_init(void)
{
    if (s_inited) {
        return ESP_OK;
    }

#if CONFIG_ECHO_WIFI_ERASE_CREDENTIALS
    {
        nvs_handle_t h;
        if (nvs_open(kNvsNamespace, NVS_READWRITE, &h) == ESP_OK) {
            nvs_erase_all(h);
            nvs_commit(h);
            nvs_close(h);
        }
        ESP_LOGW(TAG, "ECHO_WIFI_ERASE_CREDENTIALS: stored credentials cleared");
    }
#endif

    load_credentials();
    if (s_ssid[0] == '\0') {
        ESP_LOGW(TAG, "no Wi-Fi credentials: the setup AP will be started "
                      "(provision through the configuration portal)");
    }

    esp_err_t err = esp_netif_init();
    if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) {
        ESP_LOGE(TAG, "esp_netif_init: %s", esp_err_to_name(err));
        return err;
    }

    /* The default loop is shared with every other component; creating it twice
     * is not an error (echo_event_bus_init() also tolerates that). */
    err = echo_event_bus_init();
    if (err != ESP_OK) {
        return err;
    }

    s_netif = esp_netif_create_default_wifi_sta();
    if (s_netif == nullptr) {
        ESP_LOGE(TAG, "esp_netif_create_default_wifi_sta failed");
        return ESP_FAIL;
    }
    esp_netif_set_hostname(s_netif, CONFIG_ECHO_WIFI_HOSTNAME);

    /* The P4 has no radio: bring up the ESP-Hosted transport to the on-board C6
     * before esp_wifi_init() calls esp_wifi_remote_init() -> esp_hosted_reconfigure().
     * esp_hosted ships a __attribute__((constructor)) for this, but its object is
     * not linked into this image (the managed component's WHOLE_ARCHIVE property
     * is not applied here), so the call is made explicitly. esp_hosted_init() is
     * idempotent, so a future build that does run the constructor is unaffected. */
    esp_err_t hosted_err = esp_hosted_init();
    if (hosted_err != ESP_OK) {
        ESP_LOGE(TAG, "esp_hosted_init: %s - is the ESP32-C6 running the "
                      "ESP-Hosted slave firmware? (SDIO link must come up first)",
                 esp_err_to_name(hosted_err));
        esp_netif_destroy_default_wifi(s_netif);
        s_netif = nullptr;
        return hosted_err;
    }

    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    err = esp_wifi_init(&cfg);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "esp_wifi_init: %s - is the ESP32-C6 running the ESP-Hosted "
                      "slave firmware? (SDIO link must come up first)",
                 esp_err_to_name(err));
        esp_netif_destroy_default_wifi(s_netif);
        s_netif = nullptr;
        return err;
    }

    /* Credentials come from Kconfig, not NVS: the station is provisioned at
     * build time in this phase. */
    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    /* Voice latency matters more than the small current saving of modem sleep. */
    esp_wifi_set_ps(WIFI_PS_NONE);

    err = esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, &wifi_event_handler, nullptr);
    if (err == ESP_OK) {
        err = esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP,
                                         &wifi_event_handler, nullptr);
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "event handler registration: %s", esp_err_to_name(err));
        esp_wifi_deinit();
        esp_netif_destroy_default_wifi(s_netif);
        s_netif = nullptr;
        return err;
    }

    const esp_timer_create_args_t timer_args = {
        .callback = &retry_cb,
        .arg = nullptr,
        .dispatch_method = ESP_TIMER_TASK,
        .name = "echo_wifi_retry",
        .skip_unhandled_events = true,
    };
    err = esp_timer_create(&timer_args, &s_retry_timer);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "esp_timer_create: %s", esp_err_to_name(err));
        esp_wifi_deinit();
        esp_netif_destroy_default_wifi(s_netif);
        s_netif = nullptr;
        return err;
    }

    s_inited = true;
    ESP_LOGI(TAG, "hosted station initialised (ssid \"%s\", hostname \"%s\")",
             s_ssid[0] != '\0' ? s_ssid : "(none)", CONFIG_ECHO_WIFI_HOSTNAME);
    return ESP_OK;
}

esp_err_t echo_wifi_start(void)
{
    if (!s_inited) {
        return ESP_ERR_INVALID_STATE;
    }
    if (s_started) {
        return ESP_OK;
    }

    /* No credentials yet: bring up the setup AP instead of scanning forever. */
    if (s_ssid[0] == '\0') {
#if CONFIG_ECHO_WIFI_CONFIG_AP_ENABLED
        return start_config_ap();
#else
        ESP_LOGE(TAG, "no SSID configured and the configuration AP is disabled");
        return ESP_ERR_INVALID_STATE;
#endif
    }

    wifi_config_t wifi_config = {};
    memcpy(wifi_config.sta.ssid, s_ssid, strnlen(s_ssid, sizeof(wifi_config.sta.ssid)));
    memcpy(wifi_config.sta.password, s_password,
           strnlen(s_password, sizeof(wifi_config.sta.password)));
    /* Empty password => open network, anything else => at least WPA2. */
    wifi_config.sta.threshold.authmode =
        s_password[0] != '\0' ? WIFI_AUTH_WPA2_PSK : WIFI_AUTH_OPEN;
    wifi_config.sta.pmf_cfg.capable = CONFIG_ECHO_WIFI_PMF_CAPABLE;
    ESP_LOGI(TAG, "station config: auth=%s, pmf_capable=%d, password %u chars",
             wifi_config.sta.threshold.authmode == WIFI_AUTH_OPEN ? "OPEN" : "WPA2",
             (int)wifi_config.sta.pmf_cfg.capable, (unsigned)strlen(s_password));

    esp_err_t err = esp_wifi_set_mode(WIFI_MODE_STA);
    if (err == ESP_OK) {
        err = esp_wifi_set_config(WIFI_IF_STA, &wifi_config);
    }
    if (err == ESP_OK) {
        err = esp_wifi_start();
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "station start failed: %s", esp_err_to_name(err));
        publish_error(err);
        return err;
    }

    s_started = true;
    ESP_LOGI(TAG, "station starting");
    return ESP_OK;
}

esp_err_t echo_wifi_connect(void)
{
    esp_err_t err = echo_wifi_init();
    if (err != ESP_OK) {
        return err;
    }
    return echo_wifi_start();
}

esp_err_t echo_wifi_disconnect(void)
{
    if (!s_started) {
        return ESP_OK;
    }
    s_started = false;
    if (s_retry_timer != nullptr) {
        esp_timer_stop(s_retry_timer);
    }
    esp_err_t err = esp_wifi_disconnect();
    if (err != ESP_OK && err != ESP_ERR_WIFI_NOT_CONNECT) {
        ESP_LOGW(TAG, "esp_wifi_disconnect: %s", esp_err_to_name(err));
        return err;
    }
    return ESP_OK;
}

bool echo_wifi_is_connected(void)
{
    return s_connected;
}

bool echo_wifi_wait_connected(uint32_t timeout_ms)
{
    uint32_t waited = 0;
    while (!s_connected && waited < timeout_ms) {
        vTaskDelay(pdMS_TO_TICKS(100));
        waited += 100;
    }
    return s_connected;
}

esp_err_t echo_wifi_get_ip(char *buf, size_t size)
{
    if (buf == nullptr || size == 0) {
        return ESP_ERR_INVALID_ARG;
    }
    strlcpy(buf, s_ip[0] != '\0' ? s_ip : "0.0.0.0", size);
    return ESP_OK;
}

esp_err_t echo_wifi_get_mac(char *buf, size_t size)
{
    if (buf == nullptr || size < 18) {
        return ESP_ERR_INVALID_ARG;
    }
    uint8_t mac[6] = {};
    /* The P4 has no radio: esp_read_mac(ESP_MAC_WIFI_STA) yields zeros because
     * there is no STA MAC in its eFuse. The station MAC lives on the C6 and is
     * only reachable through esp_wifi (remote -> hosted) once the interface
     * exists, so try that first and fall back to esp_read_mac. */
    bool have = (esp_wifi_get_mac(WIFI_IF_STA, mac) == ESP_OK) &&
                (mac[0] | mac[1] | mac[2] | mac[3] | mac[4] | mac[5]) != 0;
    if (!have) {
        uint8_t base[6] = {};
        if (esp_read_mac(base, ESP_MAC_WIFI_STA) != ESP_OK ||
            (base[0] | base[1] | base[2] | base[3] | base[4] | base[5]) == 0) {
            return ESP_ERR_NOT_FOUND;
        }
        memcpy(mac, base, sizeof(mac));
    }
    snprintf(buf, size, "%02x:%02x:%02x:%02x:%02x:%02x",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    return ESP_OK;
}

int8_t echo_wifi_rssi(void)
{
    return s_rssi;
}

const char *echo_wifi_ssid(void)
{
    return s_ssid;
}

bool echo_wifi_config_mode_active(void)
{
    return s_config_mode;
}

const char *echo_wifi_ap_ssid(void)
{
    return CONFIG_ECHO_WIFI_CONFIG_AP_SSID;
}

esp_err_t echo_wifi_ap_ip(char *buf, size_t size)
{
    if (buf == nullptr || size == 0) {
        return ESP_ERR_INVALID_ARG;
    }
    strlcpy(buf, s_ap_ip[0] != '\0' ? s_ap_ip : CONFIG_ECHO_WIFI_AP_IP, size);
    return ESP_OK;
}

esp_err_t echo_wifi_save_credentials(const char *ssid, const char *password)
{
    if (ssid == nullptr || ssid[0] == '\0') {
        return ESP_ERR_INVALID_ARG;
    }
    strlcpy(s_ssid, ssid, sizeof(s_ssid));
    strlcpy(s_password, password != nullptr ? password : "", sizeof(s_password));

    esp_err_t err = nvs_store(kNvsKeySsid, s_ssid);
    if (err == ESP_OK) {
        err = nvs_store(kNvsKeyPassword, s_password);
    }
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "could not persist credentials: %s", esp_err_to_name(err));
        return err;
    }
    ESP_LOGI(TAG, "credentials stored (ssid \"%s\")", s_ssid);
    return ESP_OK;
}

esp_err_t echo_wifi_config_mode_stop(void)
{
    if (!s_config_mode) {
        return ESP_OK;
    }
    s_config_mode = false;
    if (s_retry_timer != nullptr) {
        esp_timer_stop(s_retry_timer);
    }
    esp_wifi_stop();
    s_started = false;
    if (s_ap_netif != nullptr) {
        esp_netif_destroy_default_wifi(s_ap_netif);
        s_ap_netif = nullptr;
    }
    publish_config_mode(false);
    ESP_LOGI(TAG, "configuration AP stopped");
    return ESP_OK;
}

int32_t echo_wifi_retry_count(void)
{
    return s_retries;
}

esp_err_t echo_wifi_time_start(void)
{
    start_sntp();
    return s_sntp_started ? ESP_OK : ESP_ERR_INVALID_STATE;
}

bool echo_wifi_time_synced(void)
{
    return time(nullptr) >= kTimeValidEpoch;
}

esp_err_t echo_wifi_time_str(char *buf, size_t size)
{
    if (buf == nullptr || size == 0) {
        return ESP_ERR_INVALID_ARG;
    }
    time_t now = time(nullptr);
    if (now < kTimeValidEpoch) {
        strlcpy(buf, "--:--:--", size);
        return ESP_ERR_INVALID_STATE;
    }
    struct tm tm_now = {};
    localtime_r(&now, &tm_now);
    if (strftime(buf, size, "%H:%M:%S", &tm_now) == 0) {
        return ESP_ERR_INVALID_SIZE;
    }
    return ESP_OK;
}
