/*
 * echo_debug — on-screen debug overlay for Echo-Cook.
 *
 * A bring-up aid rather than part of the product UI: with
 * CONFIG_ECHO_DEBUG_ENABLED on, echo_debug subscribes to the gesture events and
 * paints the last recognised gesture in the corner of one panel
 * (CONFIG_ECHO_DEBUG_GESTURE_PANEL, the 3.5" aux panel by default). The readout
 * is a small box on that display's LVGL *top* layer, so it stays visible above
 * whatever echo_screen loads, and because the layer and the widgets are not
 * clickable it never intercepts a touch.
 *
 * Like echo_status it is a sibling of echo_screen rather than a second UI owner:
 * it creates no display of its own, every LVGL call happens under echo_ui's lock
 * and it reuses echo_ui's Latin-1 fonts. The event handler runs on the event-loop
 * task, so it only stores the payload and wakes echo_debug's own task; all
 * drawing happens on that task.
 */
#pragma once

#include <stdbool.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * @brief Start the on-screen debug overlay.
 *
 * Requires echo_ui_init() to have run (at least one ready panel). Subscribes to
 * ECHO_EVT_AIR_GESTURE / ECHO_EVT_GESTURE and starts the task that owns the
 * readout; returns immediately and needs no further servicing.
 */
esp_err_t echo_debug_init(void);

/** @brief True once the overlay has been initialised. */
bool echo_debug_ready(void);

#ifdef __cplusplus
}
#endif
