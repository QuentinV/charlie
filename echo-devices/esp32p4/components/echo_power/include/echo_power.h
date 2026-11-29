/*
 * echo_power — when the panels are lit.
 *
 * The device keeps both backlights dark unless a screen is actually needed:
 *
 *   MAIN (10.1")  wakes on a wake word ("user speaks to Charlie"), a touch, or an
 *                 air gesture (the PAJ7620U2 WAVE/FORWARD "approach" gestures are
 *                 the proximity trigger), and sleeps after
 *                 CONFIG_ECHO_POWER_MAIN_IDLE_MS without one.
 *   AUX  (3.5")   stays off unless the active UI template targets it; the bundle
 *                 renderer marks it active when it shows a page on it.
 *
 * This component is the only caller of echo_display_set_backlight(); it never
 * touches LVGL (the panels keep rendering, only the light is switched) and it
 * never blocks: it subscribes to the event bus and runs one small task that sits
 * on a deadline.
 */
#pragma once

#include <stdbool.h>

#include "esp_err.h"

#include "echo_display.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * @brief Start the panel power policy. Idempotent.
 *
 * Requires echo_display_init() (panels must be up so their backlight can be
 * switched) and the default event loop. The main panel is left awake (it carries
 * the boot screen and the Charlie UI); the aux panel is switched off until the
 * bundle renderer reports a page for it.
 */
esp_err_t echo_power_init(void);

/** @brief True once the policy is running. */
bool echo_power_ready(void);

/**
 * @brief Tell the policy whether a panel has something to show.
 *
 * The bundle renderer calls this when it installs a bundle (aux active only when
 * the bundle targets that panel) and the page handler calls it as pages change.
 * A panel with no content is switched off; a panel that gains content wakes and
 * (re)starts its idle window. Safe to call from any task.
 */
void echo_power_panel_active(echo_display_id_t id, bool active);

/** @brief Restart the idle window of a panel (used for extra wake triggers). */
void echo_power_wake(echo_display_id_t id);

#ifdef __cplusplus
}
#endif
