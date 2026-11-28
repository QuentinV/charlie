/*
 * echo_provision — setup portal ("configuration mode") HTTP server.
 *
 * echo_wifi brings up a SoftAP when it has no credentials or keeps failing to
 * associate, and posts ECHO_EVT_WIFI_CONFIG_MODE. This component serves a small
 * form on that AP: the home Wi-Fi name/password and the Charlie server address.
 * Saving persists both (through echo_wifi / echo_ha, each keeping its own NVS
 * layout) and reboots into station mode.
 *
 * Threading: handlers run on the httpd task. Only NVS writes happen there; the
 * delayed restart is handed to a short-lived helper task. No LVGL is touched —
 * the on-screen instructions are painted by echo_ui from src/main.cpp.
 */
#include "echo_provision.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#include "esp_http_server.h"
#include "esp_log.h"
#include "esp_system.h"
#include "sdkconfig.h"

#include "echo_events.h"
#include "echo_ha.h"
#include "echo_wifi.h"

static const char *TAG = "echo_provision";

namespace {

httpd_handle_t s_server = nullptr;
bool           s_inited = false;

/* Shared look: a dark card that matches the panel UI. */
constexpr const char *kPageHead =
    "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
    "<title>Echo-Cook setup</title><style>"
    "body{font-family:system-ui,Arial,sans-serif;background:#0e1216;color:#f3f5f8;"
    "margin:0;padding:24px}.card{max-width:420px;margin:0 auto;background:#161c22;"
    "border-radius:12px;padding:24px}h1{font-size:1.3rem;margin:0 0 4px}"
    "p.sub{color:#93a0b0;margin:0 0 18px}label{display:block;margin:14px 0 4px;"
    "color:#93a0b0;font-size:.85rem}input{width:100%;box-sizing:border-box;"
    "padding:10px;border-radius:8px;border:1px solid #2a343d;background:#0e1216;"
    "color:#f3f5f8}button{margin-top:22px;width:100%;padding:12px;border:0;"
    "border-radius:8px;background:#4cd07a;color:#06110a;font-weight:600;"
    "font-size:1rem}</style></head><body><div class=\"card\">";

constexpr const char *kPageFoot = "</div></body></html>";

/* Escape the few characters that would break out of an HTML attribute. */
void html_escape(const char *in, char *out, size_t out_size)
{
    size_t o = 0;
    if (in == nullptr) {
        in = "";
    }
    for (const char *p = in; *p != '\0' && (o + 8) < out_size; p++) {
        switch (*p) {
        case '&':  o += (size_t)snprintf(out + o, out_size - o, "&amp;");  break;
        case '<':  o += (size_t)snprintf(out + o, out_size - o, "&lt;");   break;
        case '>':  o += (size_t)snprintf(out + o, out_size - o, "&gt;");   break;
        case '"':  o += (size_t)snprintf(out + o, out_size - o, "&quot;"); break;
        case '\'': o += (size_t)snprintf(out + o, out_size - o, "&#39;");  break;
        default:   out[o++] = *p; break;
        }
    }
    out[o] = '\0';
}

int hex_val(char c)
{
    if (c >= '0' && c <= '9') {
        return c - '0';
    }
    if (c >= 'a' && c <= 'f') {
        return c - 'a' + 10;
    }
    return c - 'A' + 10;
}

/*
 * Decode application/x-www-form-urlencoded data ("%XX" -> byte, "+" -> space).
 *
 * httpd_query_key_value() in this IDF (5.5) returns the raw, still-encoded
 * value - httpd_parse.c copies the bytes without decoding. A WPA2 password
 * containing any character the browser encodes (a space as "+", and anything
 * outside A-Za-z0-9*-._ as "%XX") would otherwise be stored mangled and the
 * 4-way handshake would time out (WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT), which
 * looks exactly like a wrong password.
 */
void url_decode(const char *in, char *out, size_t out_size)
{
    if (out_size == 0) {
        return;
    }
    size_t o = 0;
    if (in == nullptr) {
        in = "";
    }
    for (const char *p = in; *p != '\0' && o + 1 < out_size; p++) {
        if (*p == '%' && isxdigit((unsigned char)p[1]) && isxdigit((unsigned char)p[2])) {
            out[o++] = (char)((hex_val(p[1]) << 4) | hex_val(p[2]));
            p += 2;
        } else if (*p == '+') {
            out[o++] = ' ';
        } else {
            out[o++] = *p;
        }
    }
    out[o] = '\0';
}

/* Read the (already bounded) request body into buf, NUL-terminated. */
esp_err_t read_body(httpd_req_t *req, char *buf, size_t size)
{
    if (size == 0) {
        return ESP_ERR_INVALID_ARG;
    }
    size_t want = (size_t)req->content_len;
    if (want >= size) {
        want = size - 1;
    }
    size_t got = 0;
    while (got < want) {
        int r = httpd_req_recv(req, buf + got, want - got);
        if (r == HTTPD_SOCK_ERR_TIMEOUT) {
            continue;
        }
        if (r <= 0) {
            return ESP_FAIL;
        }
        got += (size_t)r;
    }
    buf[got] = '\0';
    return ESP_OK;
}

/* Restarting is the reliable way to leave the setup AP and join the new
 * network; done on a helper task so the HTTP response is flushed first. */
void schedule_reboot(void)
{
#if CONFIG_ECHO_PROVISION_REBOOT_ON_SAVE
    if (xTaskCreate([](void *) {
            vTaskDelay(pdMS_TO_TICKS(1500));
            esp_restart();
        }, "prov_reboot", 2048, nullptr, 3, nullptr) != pdPASS) {
        ESP_LOGE(TAG, "could not start the reboot helper");
    }
#endif
}

esp_err_t root_get_handler(httpd_req_t *req)
{
    char ssid[96];
    char server[96];
    char raw_server[64] = {};
    uint16_t port = 0;

    html_escape(echo_wifi_ssid(), ssid, sizeof(ssid));
    echo_ha_get_server(raw_server, sizeof(raw_server), &port);
    html_escape(raw_server, server, sizeof(server));

    char *page = (char *)malloc(2048);
    if (page == nullptr) {
        httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "no memory");
        return ESP_OK;
    }
    snprintf(page, 2048,
             "%s"
             "<h1>Echo-Cook setup</h1>"
             "<p class=\"sub\">Enter your Wi-Fi network and the Charlie server.</p>"
             "<form method=\"post\" action=\"/save\">"
             "<label for=\"ssid\">Wi-Fi name (SSID)</label>"
             "<input id=\"ssid\" name=\"ssid\" value=\"%s\" maxlength=\"32\" required>"
             "<label for=\"password\">Wi-Fi password</label>"
             "<input id=\"password\" name=\"password\" type=\"password\" maxlength=\"64\">"
             "<label for=\"server\">Charlie server IP</label>"
             "<input id=\"server\" name=\"server\" value=\"%s\" maxlength=\"63\">"
             "<label for=\"port\">Charlie port</label>"
             "<input id=\"port\" name=\"port\" value=\"%u\" inputmode=\"numeric\">"
             "<button type=\"submit\">Save and restart</button>"
             "</form>%s",
             kPageHead, ssid, server, (unsigned)port, kPageFoot);

    httpd_resp_set_type(req, "text/html; charset=utf-8");
    esp_err_t err = httpd_resp_send(req, page, HTTPD_RESP_USE_STRLEN);
    free(page);
    return err;
}

esp_err_t save_post_handler(httpd_req_t *req)
{
    char body[640];
    if (read_body(req, body, sizeof(body)) != ESP_OK) {
        httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "could not read the form");
        return ESP_OK;
    }

    /* httpd_query_key_value() splits the pairs but does NOT URL-decode, so the
     * value is decoded here (see url_decode()). The raw buffer is sized for the
     * worst case: a 64-character password where every byte is "%XX". */
    char raw[256];
    char ssid[64] = {};
    char password[96] = {};
    char server[64] = {};
    char port_str[8] = {};
    if (httpd_query_key_value(body, "ssid", raw, sizeof(raw)) == ESP_OK) {
        url_decode(raw, ssid, sizeof(ssid));
    }
    if (httpd_query_key_value(body, "password", raw, sizeof(raw)) == ESP_OK) {
        url_decode(raw, password, sizeof(password));
    }
    if (httpd_query_key_value(body, "server", raw, sizeof(raw)) == ESP_OK) {
        url_decode(raw, server, sizeof(server));
    }
    if (httpd_query_key_value(body, "port", raw, sizeof(raw)) == ESP_OK) {
        url_decode(raw, port_str, sizeof(port_str));
    }

    if (ssid[0] == '\0') {
        httpd_resp_send_err(req, HTTPD_400_BAD_REQUEST, "the Wi-Fi name is required");
        return ESP_OK;
    }

    esp_err_t err = echo_wifi_save_credentials(ssid, password);
    if (err != ESP_OK) {
        httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR,
                            "could not save the Wi-Fi credentials");
        return ESP_OK;
    }

    if (server[0] != '\0') {
        long p = strtol(port_str, nullptr, 10);
        err = echo_ha_save_server(server, (p > 0 && p <= 65535) ? (uint16_t)p : 0);
        if (err != ESP_OK) {
            ESP_LOGW(TAG, "Charlie server not saved: %s", esp_err_to_name(err));
        }
    }

    char shown[96];
    html_escape(ssid, shown, sizeof(shown));
    ESP_LOGI(TAG, "credentials saved via portal (ssid \"%s\")", shown);

    char *page = (char *)malloc(1024);
    if (page == nullptr) {
        httpd_resp_send_err(req, HTTPD_500_INTERNAL_SERVER_ERROR, "no memory");
        return ESP_OK;
    }
    snprintf(page, 1024,
             "%s<h1>Saved</h1><p class=\"sub\">Connecting to \"%s\"%s.</p>%s",
             kPageHead, shown,
#if CONFIG_ECHO_PROVISION_REBOOT_ON_SAVE
             " and restarting",
#else
             " on next boot",
#endif
             kPageFoot);
    httpd_resp_set_type(req, "text/html; charset=utf-8");
    httpd_resp_send(req, page, HTTPD_RESP_USE_STRLEN);
    free(page);

    schedule_reboot();
    return ESP_OK;
}

/* Catch-all: send every other GET to the form so phones treat this as a
 * captive portal and open the page by themselves. */
esp_err_t redirect_get_handler(httpd_req_t *req)
{
    char ap_ip[16] = {};
    echo_wifi_ap_ip(ap_ip, sizeof(ap_ip));
    char location[32];
    snprintf(location, sizeof(location), "http://%s/", ap_ip);
    httpd_resp_set_status(req, "302 Found");
    httpd_resp_set_hdr(req, "Location", location);
    httpd_resp_send(req, nullptr, 0);
    return ESP_OK;
}

const httpd_uri_t kRootGet = {
    .uri = "/", .method = HTTP_GET, .handler = root_get_handler, .user_ctx = nullptr};
const httpd_uri_t kSavePost = {
    .uri = "/save", .method = HTTP_POST, .handler = save_post_handler, .user_ctx = nullptr};
const httpd_uri_t kCatchAllGet = {
    .uri = "/*", .method = HTTP_GET, .handler = redirect_get_handler, .user_ctx = nullptr};

esp_err_t start_server(void)
{
    if (s_server != nullptr) {
        return ESP_OK;
    }
    httpd_config_t cfg = HTTPD_DEFAULT_CONFIG();
    cfg.server_port = CONFIG_ECHO_PROVISION_HTTP_PORT;
    cfg.max_uri_handlers = 6;
    cfg.stack_size = 6144;
    cfg.lru_purge_enable = true;

    esp_err_t err = httpd_start(&s_server, &cfg);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "httpd_start: %s", esp_err_to_name(err));
        s_server = nullptr;
        return err;
    }
    httpd_register_uri_handler(s_server, &kRootGet);
    httpd_register_uri_handler(s_server, &kSavePost);
    httpd_register_uri_handler(s_server, &kCatchAllGet);

    char ap_ip[16] = {};
    echo_wifi_ap_ip(ap_ip, sizeof(ap_ip));
    ESP_LOGI(TAG, "setup portal on http://%s/ (port %d)", ap_ip,
             CONFIG_ECHO_PROVISION_HTTP_PORT);
    return ESP_OK;
}

void stop_server(void)
{
    if (s_server == nullptr) {
        return;
    }
    httpd_stop(s_server);
    s_server = nullptr;
    ESP_LOGI(TAG, "setup portal stopped");
}

/* Runs on the default event loop: only start/stop the server, no blocking work. */
void config_mode_handler(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)id;
    const echo_wifi_config_t *cfg = (const echo_wifi_config_t *)data;
    if (cfg != nullptr && cfg->active) {
        (void)start_server();
    } else {
        stop_server();
    }
}

}  // namespace

esp_err_t echo_provision_init(void)
{
    if (s_inited) {
        return ESP_OK;
    }
    esp_err_t err = echo_event_bus_init();
    if (err != ESP_OK) {
        return err;
    }
    err = echo_event_bus_subscribe(ECHO_EVT_WIFI_CONFIG_MODE, config_mode_handler, nullptr);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "could not subscribe to config-mode events: %s", esp_err_to_name(err));
        return err;
    }
    s_inited = true;

    /* The AP may already be up if echo_wifi was started before us. */
    if (echo_wifi_config_mode_active()) {
        (void)start_server();
    }
    return ESP_OK;
}

bool echo_provision_running(void)
{
    return s_server != nullptr;
}
