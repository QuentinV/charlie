/*
 * echo_wakeword_mock — handle for the mock (loudness-gate) test engine.
 *
 * The engine lives in engines/mock_engine.cpp and is only compiled when
 * CONFIG_ECHO_WAKEWORD_TEST_ENGINE is set. This header lets application code
 * include it unconditionally and attach it without hand-written externs:
 *
 *     #include "echo_wakeword.h"
 *     #include "echo_wakeword_mock.h"
 *
 *     #if CONFIG_ECHO_WAKEWORD_TEST_ENGINE
 *         ESP_ERROR_CHECK(echo_wakeword_attach_engine(&echo_wakeword_mock_engine));
 *     #endif
 *     ESP_ERROR_CHECK(echo_wakeword_init(&cfg));
 *
 * It is a bench aid for verifying microphone -> Charlie -> speaker before the
 * trained "Hey Charlie" model exists; it is not a real wake word.
 */

#pragma once

#include "echo_wakeword.h"

#if defined(CONFIG_ECHO_WAKEWORD_TEST_ENGINE)

#ifdef __cplusplus
extern "C" {
#endif

/* Energy gate: returns 1.0 when a window's RMS crosses
 * CONFIG_ECHO_WAKEWORD_TEST_RMS, otherwise 0.0. Stateless API. */
extern const echo_wakeword_engine_t echo_wakeword_mock_engine;

#ifdef __cplusplus
}
#endif

#endif /* CONFIG_ECHO_WAKEWORD_TEST_ENGINE */
