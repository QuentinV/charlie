/*
 * Mock wake-word engine for echo_wakeword — bring-up / bench test only.
 *
 * It is a loudness gate: each 40 ms window is scored by its RMS and the engine
 * reports full confidence when the level crosses CONFIG_ECHO_WAKEWORD_TEST_RMS.
 * That is enough to drive the whole conversation path
 * (echo_audio monitor -> echo_wakeword -> echo_voice -> echo_ha) before the
 * trained "Hey Charlie" model exists, so the microphone, the Charlie WebSocket
 * link and the speaker can be verified end to end with a clap or a spoken word.
 *
 * It is NOT a wake word. Enable it with CONFIG_ECHO_WAKEWORD_TEST_ENGINE=y and
 * remove it (attach echo_wakeword_tflite_engine instead) once hey_charlie.tflite
 * is flashed in the "model" partition.
 *
 * Contract (see include/echo_wakeword.h):
 *   init(threshold)  called once from echo_wakeword_init(); ESP_OK on success.
 *   score(window)    one window of ECHO_WAKEWORD_WINDOW_SAMPLES mono samples
 *                    (16 kHz), returns a confidence in [0.0, 1.0]. Called on the
 *                    capture task every 10 ms hop, so it must stay cheap and
 *                    allocation-free.
 *   deinit()         optional; releases nothing here.
 */

#include "sdkconfig.h"

#if CONFIG_ECHO_WAKEWORD_TEST_ENGINE

#include <math.h>

#include "esp_log.h"

#include "echo_wakeword.h"
#include "echo_wakeword_mock.h"

static const char *TAG = "ww_mock";

/* 16-bit full-scale RMS a window must exceed to count as a hit. Tunable from
 * menuconfig while the gate stands in for the model. */
static float s_rms_trigger = (float)CONFIG_ECHO_WAKEWORD_TEST_RMS;

static esp_err_t engine_init(float threshold)
{
    /* The policy threshold is irrelevant to a 0/1 gate (any hit is exactly 1.0),
     * so it is only logged. The knob that moves the trigger point is the RMS. */
    (void)threshold;
    ESP_LOGW(TAG,
             "TEST wake-word engine active (RMS gate %d) - this is NOT \"Hey Charlie\"",
             CONFIG_ECHO_WAKEWORD_TEST_RMS);
    return ESP_OK;
}

static float engine_score(const int16_t *window, size_t samples)
{
    if (window == NULL || samples == 0) {
        return 0.0f;
    }

    double sum = 0.0;
    for (size_t i = 0; i < samples; i++) {
        const double v = (double)window[i];
        sum += v * v;
    }
    const double rms = sqrt(sum / (double)samples);

    return rms >= (double)s_rms_trigger ? 1.0f : 0.0f;
}

static void engine_deinit(void)
{
    /* Nothing to release: the gate holds no buffers. */
}

extern "C" const echo_wakeword_engine_t echo_wakeword_mock_engine = {
    engine_init,    /* esp_err_t (*)(float threshold)                       */
    engine_score,   /* float     (*)(const int16_t *window, size_t samples) */
    engine_deinit,  /* void      (*)(void)                                  */
};

#endif /* CONFIG_ECHO_WAKEWORD_TEST_ENGINE */
