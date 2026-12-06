/*
 * echo_voice — the "Hey Charlie" conversation loop for the echo-cook device.
 *
 * Glue only: echo_audio owns the microphone and speaker, echo_wakeword owns the
 * detection policy and echo_ha owns the Charlie protocol. This component decides
 * what happens between them:
 *
 *   capture (continuous)  -> echo_wakeword_feed()
 *   wake word detected    -> post ECHO_EVT_WAKE_WORD, "start", record, "end"
 *   playAudio received    -> suppress detection, play TTS, handle follow-up
 *
 * Nothing here blocks: every hop is either a queue push (echo_audio_play) or a
 * short WebSocket send.
 */
#pragma once

#include <stdbool.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * @brief Start the conversation loop. Idempotent.
 *
 * Requires echo_wakeword_init() and echo_audio_start() to have run and
 * echo_audio_is_ready() to be true; returns ESP_ERR_INVALID_STATE otherwise.
 */
esp_err_t echo_voice_init(void);

/** @brief True once the loop is wired up. */
bool echo_voice_ready(void);

/**
 * @brief What the conversation loop is doing right now.
 *
 * Mirrors the ESP32HomeAssistant state machine this file implements; the screen
 * header reads it to say what Charlie is up to ("Inactif", "A l'ecoute", ...).
 * Values are appended, never renumbered: the states are reported in logs and on
 * the panel.
 */
typedef enum {
    ECHO_VOICE_STATE_IDLE = 0,  /*!< Waiting for the wake word.                  */
    ECHO_VOICE_STATE_LISTENING, /*!< Recording an utterance (wake or follow-up). */
    ECHO_VOICE_STATE_PROCESSING,/*!< Utterance sent, no reply yet.               */
    ECHO_VOICE_STATE_SPEAKING,  /*!< The reply is streaming / playing.           */
    ECHO_VOICE_STATE_FOLLOWUP,  /*!< Reply done, listening for the next question. */
} echo_voice_state_t;

/**
 * @brief Snapshot of the state above. Safe from any task; never blocks.
 *
 * Polled rather than pushed: the display already wakes on its own tick for the
 * clock, so one call there is cheaper than an event per transition. Returns
 * ECHO_VOICE_STATE_IDLE when the loop is not wired up (voice disabled, or a
 * Kconfig without the wake word).
 */
echo_voice_state_t echo_voice_state(void);

#ifdef __cplusplus
}
#endif
