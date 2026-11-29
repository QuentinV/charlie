/*
 * echo_ota — over-the-air firmware update for Echo-Cook.
 *
 * The Charlie server asks a device to update by sending the `OTA` command over
 * the WebSocket. echo_ha forwards that request as ECHO_EVT_OTA_REQUESTED and this
 * component does the rest: it downloads the binary published for the device type
 * from the server's HTTP API and flashes it with esp_https_ota(), then reboots.
 *
 * The URL mirrors the Arduino library and the server route:
 *   http://<charlie server>:9300/api/echo/<device type>/latest/firmware.bin
 * The server host is read from echo_ha (the same address the WebSocket uses);
 * only the HTTP port and the device type are configured here.
 *
 * A freshly flashed image boots in the "pending verify" state: the bootloader
 * rolls back to the previous slot unless echo_ota_confirm_boot() runs. app_main()
 * calls it once the boot has completed, so an image that never reaches the end of
 * app_main is reverted on the next reset.
 */
#pragma once

#include <stdbool.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/** URL of the firmware the Charlie server serves (printf: host, port, type). */
#define ECHO_OTA_URL_FORMAT "http://%s:%u/api/echo/%s/latest/firmware.bin"

/**
 * @brief Subscribe to ECHO_EVT_OTA_REQUESTED. Idempotent.
 *
 * Starts nothing by itself: the update only runs when the server asks for one
 * (or echo_ota_start() is called directly).
 */
esp_err_t echo_ota_init(void);

/**
 * @brief Download and flash the firmware at @p url, then reboot.
 *
 * Returns immediately: the transfer runs on its own task. Rejected with
 * ESP_ERR_INVALID_STATE while an update is already in progress.
 */
esp_err_t echo_ota_start(const char *url);

/** @brief True while an update is downloading/flashing. */
bool echo_ota_in_progress(void);

/**
 * @brief Confirm the running image after an update (rollback builds).
 *
 * No-op unless CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE is set. Call it once the
 * device is known to be healthy; without it the bootloader reverts a pending
 * image on the next reset.
 */
void echo_ota_confirm_boot(void);

#ifdef __cplusplus
}
#endif
