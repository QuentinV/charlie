/*
 * Echo-Cook kitchen screen.
 *
 * The panel UI is built in C++ — nothing is pulled as a JSON bundle any more.
 *
 *   10.1" panel    five pages (dashboard, overview, recipes, courses, status)
 *                  under a sticky header (clock / Charlie state / last answer /
 *                  volume) and a persistent nav bar. A swipe left/right changes
 *                  page, except on the overview while a recipe is cooking, where
 *                  it moves through the recipe's steps; on the dashboard a tap
 *                  cycles the pushed screens.
 *   3.5" panel     the clock and date while idle; the ingredients of the active
 *                  recipe while a dish is cooking.
 *
 * Data paths:
 *   timers   pushed by Charlie over the WebSocket (ECHO_EVT_TIMERS)
 *   recipes  the REST API (GET /api/recipes)
 *   active   the cooking session (GET /api/cook/<id>; a step is posted back to
 *            /api/cook/<id>/step, a recipe is opened with /api/cook/<id>/open)
 *
 * Threading: all LVGL calls happen on the echo_ui task through its service
 * hook; this component never opens its own rendering task.
 */
#pragma once

#include <stdbool.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * @brief Start the kitchen screen. Requires echo_ui_init() to have run.
 *
 * Seeds the model, installs the service hook on the UI task and starts the
 * small REST task that refreshes the recipe library, the shopping list and the
 * active cooking session. The pages themselves are built lazily on the first
 * UI-task iteration, inside the LVGL lock. Idempotent.
 */
esp_err_t echo_screen_init(void);

/** @brief True once the service hook is installed and the pages are up. */
bool echo_screen_ready(void);

#ifdef __cplusplus
}
#endif
