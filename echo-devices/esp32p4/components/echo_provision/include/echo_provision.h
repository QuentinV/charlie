/*
 * echo_provision — Wi-Fi + Charlie-server setup portal ("configuration mode").
 *
 * When echo_wifi cannot reach its network (no credentials, or too many failed
 * associations) it brings up a SoftAP and posts ECHO_EVT_WIFI_CONFIG_MODE. This
 * component then serves a small captive portal on that AP where the user enters
 * the home Wi-Fi name / password and the Charlie server address. Both are
 * persisted to NVS and the device reboots into station mode.
 *
 * It is a sibling of echo_status / echo_debug: it owns no display and no LVGL.
 * The on-screen instructions are painted by echo_ui (driven from src/main.cpp
 * on the same event), so the portal and the panels stay in sync.
 */
#pragma once

#include <stdbool.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * @brief Subscribe to config-mode events and start the portal if already up.
 *
 * Idempotent. Call it before echo_wifi_connect() so the event that starts the
 * setup AP is not missed; it also polls once at init in case the AP came up
 * first.
 */
esp_err_t echo_provision_init(void);

/** @brief True while the setup portal HTTP server is running. */
bool echo_provision_running(void);

#ifdef __cplusplus
}
#endif
