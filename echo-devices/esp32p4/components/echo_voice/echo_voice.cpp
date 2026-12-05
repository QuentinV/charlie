/*
 * echo_voice — wake word -> microphone -> Charlie upload, plus TTS playback.
 *
 * The three participants stay ignorant of each other; this file is the only
 * place that knows the whole conversation:
 *
 *   echo_audio monitor  -> echo_wakeword_feed()          (always)
 *   echo_wakeword hit   -> ECHO_EVT_WAKE_WORD + record   (on detection)
 *   echo_audio sink     -> echo_ha_send_utterance_audio() (while recording)
 *   silence / cap       -> echo_ha_send_utterance_end()
 *   playAudio / TTS     -> echo_audio_play() + suppression
 *   ECHO_EVT_HA_TTS_END -> unsuppress, optional follow-up re-listen
 */
#include "echo_voice.h"

#include "sdkconfig.h"

#if defined(CONFIG_ECHO_VOICE_ENABLED)

#include <math.h>

#include "esp_log.h"
#include "esp_timer.h"

#include "echo_audio.h"
#include "echo_events.h"
#include "echo_ha.h"
#include "echo_wakeword.h"

static const char *TAG = "echo_voice";

#define UTTERANCE_MAX_MS CONFIG_ECHO_VOICE_UTTERANCE_MAX_MS
#define SILENCE_MS       CONFIG_ECHO_VOICE_SILENCE_MS
#define SILENCE_RMS      CONFIG_ECHO_VOICE_SILENCE_RMS
#define VAD_NOISE_FACTOR CONFIG_ECHO_VOICE_VAD_NOISE_FACTOR
#define VAD_MAX_RMS      CONFIG_ECHO_VOICE_VAD_MAX_RMS
#define TTS_RATE_HZ      CONFIG_ECHO_VOICE_TTS_RATE_HZ
#define FOLLOWUP_TIMEOUT_MS CONFIG_ECHO_VOICE_FOLLOWUP_TIMEOUT_MS
#define TTS_WARMUP_MS    CONFIG_ECHO_VOICE_TTS_WARMUP_MS
#define PROCESSING_MAX_MS CONFIG_ECHO_VOICE_PROCESSING_MAX_MS

/* Milliseconds of audio in one capture frame (16 kHz mono). */
#define FRAME_MS(samples) \
    ((uint32_t)((uint64_t)(samples) * 1000 / CONFIG_ECHO_AUDIO_SAMPLE_RATE_HZ))

static struct {
    bool              ready;
    volatile bool     listening;         /* recording an utterance              */
    int64_t           listen_deadline_us;
    volatile uint32_t silence_ms;
    volatile uint32_t noise_floor;       /* ambient RMS, tracked when not recording */

    /* TTS / conversation state (all touched on the event-loop task except
     * followup_* and processing, which the capture task also touches: it opens
     * the follow-up window's recording and expires a reply that never came). */
    bool              tts_active;        /* reply streaming / playing           */
    volatile bool     processing;        /* utterance sent, no reply yet        */
    volatile int64_t  processing_deadline_us; /* when "processing" gives up     */
    volatile bool     followup_waiting;  /* conversation: wait for the user      */
    int64_t           followup_deadline_us;
    bool              warmup;            /* post-reply detection warm-up        */
    esp_timer_handle_t warmup_timer;
} s_voice;

static void voice_end_listen(void);
static void voice_begin_listen(bool with_preroll);
static void voice_apply_suppression(void);

/* ---- adaptive voice-activity level -------------------------------------- */

/* RMS of one 16-bit PCM frame (0 when empty). */
static uint32_t vad_frame_rms(const int16_t *pcm, size_t samples)
{
    if (samples == 0) {
        return 0;
    }
    int64_t sum = 0;
    for (size_t i = 0; i < samples; i++) {
        const int32_t v = pcm[i];
        sum += v * v;
    }
    return (uint32_t)sqrt((double)sum / (double)samples);
}

/* Track the room's noise floor: follow a quieter room immediately, creep up
 * slowly otherwise, so a burst of speech cannot raise the reference for long. */
static void vad_track_floor(uint32_t rms)
{
    uint32_t floor = s_voice.noise_floor;
    if (rms < floor) {
        floor = rms;
    } else {
        floor += (rms - floor) / 64;
    }
    if (floor < 1) {
        floor = 1;
    }
    s_voice.noise_floor = floor;
}

/* A frame counts as speech when it clears the ambient floor by VAD_NOISE_FACTOR,
 * never below the configured absolute floor and never above the clamp. */
static uint32_t vad_threshold(void)
{
    uint32_t thr = s_voice.noise_floor * (uint32_t)VAD_NOISE_FACTOR;
    if (thr < (uint32_t)SILENCE_RMS) {
        thr = (uint32_t)SILENCE_RMS;
    }
    if (thr > (uint32_t)VAD_MAX_RMS) {
        thr = (uint32_t)VAD_MAX_RMS;
    }
    return thr;
}

/* ---- detection gating + warm-up ----------------------------------------- */

/* Wake-word reporting is muted whenever the device is busy with its own audio:
 * streaming/playing a reply, recording an utterance, waiting out a conversation
 * follow-up, or inside the short warm-up after a reply. The engine is still fed
 * (it carries streaming feature state); only the reporting is gated. This mirrors
 * the S3 firmware, which stops classifying during recordMode / expectFollowUp and
 * needs a clean window after TTS. */
static void voice_apply_suppression(void)
{
    const bool busy = s_voice.tts_active || s_voice.listening ||
                      s_voice.followup_waiting || s_voice.warmup;
    echo_wakeword_set_suppressed(busy);
}

static void voice_warmup_cb(void *arg)
{
    (void)arg;
    s_voice.warmup = false;
    voice_apply_suppression();
}

/* ---- ear: feed every captured frame to the wake word engine ------------- */

static void voice_monitor(const int16_t *pcm, size_t samples, bool preroll, void *ctx)
{
    (void)ctx;
    (void)preroll;
    const uint32_t rms = vad_frame_rms(pcm, samples);

    /* A reply that never arrived must not leave the panel saying "Un instant..."
     * for ever: the server can stay silent (a dropped WebSocket frame, a tool
     * that hangs). Nothing else in the loop depends on this flag, so the display
     * is the only thing that changes when it expires. */
    if (s_voice.processing && esp_timer_get_time() >= s_voice.processing_deadline_us) {
        s_voice.processing = false;
        s_voice.processing_deadline_us = 0;
        ESP_LOGW(TAG, "no reply after %d ms, back to idle", PROCESSING_MAX_MS);
    }

    /* Track the ambient level whenever we are not recording, so the silence
     * decision below has a reference for the current room. */
    vad_track_floor(rms);
    (void)echo_wakeword_feed(pcm, samples);

    /* Conversation follow-up: wait for the user to start speaking, then record
     * only their speech (no wake-word window), exactly like the S3. If nothing
     * arrives before the deadline, drop back to wake-word mode silently. */
    if (s_voice.followup_waiting) {
        if (rms >= vad_threshold()) {
            s_voice.followup_waiting = false;
            s_voice.followup_deadline_us = 0;
            ESP_LOGI(TAG, "follow-up speech detected");
            voice_begin_listen(false);
        } else if (esp_timer_get_time() >= s_voice.followup_deadline_us) {
            s_voice.followup_waiting = false;
            s_voice.followup_deadline_us = 0;
            voice_apply_suppression();
            ESP_LOGI(TAG, "follow-up timeout, back to wake word");
        }
    }
}

/* ---- mouth: hand each recorded frame to the Charlie client -------------- */

static void voice_sink(const int16_t *pcm, size_t samples, bool preroll, void *ctx)
{
    (void)ctx;
    if (!s_voice.listening || samples == 0) {
        return;
    }

    (void)echo_ha_send_utterance_audio(pcm, samples * sizeof(int16_t));

    /* The pre-roll is the wake-word window buffered before the trigger. Send it
     * so the server can validate the phrase, but never let it drive the VAD: it
     * is history, and its leading silence would end the turn before the live
     * speech arrives. */
    if (preroll) {
        return;
    }

    /* Energy VAD: end the turn after SILENCE_MS of frames that stay below the
     * adaptive threshold (max of the configured floor and the tracked noise
     * floor), which keeps turn-taking working in a quiet or a loud room. */
    if (vad_frame_rms(pcm, samples) >= vad_threshold()) {
        s_voice.silence_ms = 0;
    } else {
        s_voice.silence_ms += FRAME_MS(samples);
    }

    if (s_voice.silence_ms >= SILENCE_MS ||
        esp_timer_get_time() >= s_voice.listen_deadline_us) {
        voice_end_listen();
    }
}

/* ---- conversation state ------------------------------------------------- */

static void voice_begin_listen(bool with_preroll)
{
    if (!echo_ha_is_connected()) {
        ESP_LOGW(TAG, "not listening: Charlie server is not connected");
        return;
    }
    esp_err_t err = echo_ha_send_utterance_start();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "could not open the utterance: %s", esp_err_to_name(err));
        return;
    }

    s_voice.silence_ms = 0;
    s_voice.listen_deadline_us = esp_timer_get_time() + (int64_t)UTTERANCE_MAX_MS * 1000;
    s_voice.processing = false;
    s_voice.listening = true;
    voice_apply_suppression();
    err = echo_audio_capture_start(voice_sink, NULL, UTTERANCE_MAX_MS, with_preroll);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "capture start failed: %s", esp_err_to_name(err));
        s_voice.listening = false;
        voice_apply_suppression();
        (void)echo_ha_send_utterance_end();
        return;
    }
    ESP_LOGI(TAG, "listening (max %d ms, %s)", UTTERANCE_MAX_MS,
             with_preroll ? "wake word + pre-roll" : "follow-up");
}

static void voice_end_listen(void)
{
    if (!s_voice.listening) {
        return;
    }
    s_voice.listening = false;
    (void)echo_audio_capture_stop();
    esp_err_t err = echo_ha_send_utterance_end();
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "could not close the utterance: %s", esp_err_to_name(err));
    } else {
        /* The turn is with the server now: the panel says "Un instant..." until
         * the reply starts playing (voice_on_play_audio) or the deadline in
         * voice_monitor() expires. */
        s_voice.processing = true;
        s_voice.processing_deadline_us = esp_timer_get_time() + (int64_t)PROCESSING_MAX_MS * 1000;
    }
    voice_apply_suppression();
    ESP_LOGI(TAG, "utterance sent");
}

/* ---- wake word ---------------------------------------------------------- */

static void voice_on_wake(void *ctx)
{
    (void)ctx;
    /* Detection is gated while busy, so this should not fire then; guard anyway. */
    if (s_voice.tts_active || s_voice.listening || s_voice.followup_waiting ||
        s_voice.warmup) {
        return;
    }

    echo_wakeword_stats_t stats = {};
    echo_wakeword_get_stats(&stats);

    echo_wake_word_t evt = {};
    evt.score_permille = (uint32_t)(stats.last_score * 1000.0f + 0.5f);
    evt.timestamp_us = esp_timer_get_time();
    (void)echo_event_bus_post(ECHO_EVT_WAKE_WORD, &evt, sizeof(evt));

    ESP_LOGI(TAG, "wake word detected (score %.3f)", (double)stats.last_score);
    /* A fresh wake carries the buffered wake-word window with the utterance. */
    voice_begin_listen(true);
}

/* ---- assistant reply (TTS) --------------------------------------------- */

static void voice_on_play_audio(bool follow_up, void *ctx)
{
    (void)follow_up;
    (void)ctx;
    /* A reply is about to stream: mute the detector (no AEC in this path yet),
     * drop any half-open turn and cancel a pending warm-up / follow-up. */
    s_voice.tts_active = true;
    s_voice.processing = false;
    s_voice.followup_waiting = false;
    s_voice.followup_deadline_us = 0;
    if (s_voice.warmup_timer != NULL) {
        esp_timer_stop(s_voice.warmup_timer);
    }
    s_voice.warmup = false;
    if (s_voice.listening) {
        voice_end_listen();
    }
    voice_apply_suppression();
}

static void voice_on_tts_audio(const uint8_t *pcm, size_t len, void *ctx)
{
    (void)ctx;
    const size_t samples = len / sizeof(int16_t);
    if (samples > 0) {
        (void)echo_audio_play((const int16_t *)pcm, samples, TTS_RATE_HZ);
    }
}

/* ---- event bus ---------------------------------------------------------- */

static void voice_on_tts_end(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)id;
    const echo_ha_tts_t *tts = (const echo_ha_tts_t *)data;

    (void)echo_audio_play_end();
    s_voice.tts_active = false;
    /* The reply is over whether or not anything was streamed (a server answer
     * with no TTS audio ends here directly). */
    s_voice.processing = false;
    s_voice.processing_deadline_us = 0;

    if (tts != NULL && tts->follow_up) {
        /* Conversation mode: keep the mic muted and wait for the user to speak
         * (no wake-word window, no detection) up to the server's timeout. */
        const uint32_t wait_ms = tts->timeout_ms ? tts->timeout_ms : FOLLOWUP_TIMEOUT_MS;
        s_voice.followup_waiting = true;
        s_voice.followup_deadline_us = esp_timer_get_time() + (int64_t)wait_ms * 1000;
        voice_apply_suppression();
        ESP_LOGI(TAG, "follow-up window open (%u ms)", (unsigned)wait_ms);
    } else {
        /* Back to wake-word mode, but only after a clean warm-up so the speaker's
         * tail cannot re-trigger the detector. */
        if (s_voice.warmup_timer != NULL && TTS_WARMUP_MS > 0) {
            s_voice.warmup = true;
            esp_timer_stop(s_voice.warmup_timer);
            esp_timer_start_once(s_voice.warmup_timer, (uint64_t)TTS_WARMUP_MS * 1000ULL);
        }
        voice_apply_suppression();
    }
}

static void voice_on_ha_status(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    (void)id;
    const echo_ha_status_t *st = (const echo_ha_status_t *)data;
    if (st != NULL && !st->connected) {
        /* The link dropped: drop anything in flight so the next connection
         * starts from a clean state. */
        s_voice.listening = false;
        s_voice.followup_waiting = false;
        s_voice.followup_deadline_us = 0;
        s_voice.tts_active = false;
        s_voice.processing = false;
        s_voice.processing_deadline_us = 0;
        s_voice.warmup = false;
        if (s_voice.warmup_timer != NULL) {
            esp_timer_stop(s_voice.warmup_timer);
        }
        (void)echo_audio_capture_stop();
        (void)echo_audio_play_end();
        voice_apply_suppression();
    }
}

/* ---- public API --------------------------------------------------------- */

esp_err_t echo_voice_init(void)
{
    if (s_voice.ready) {
        return ESP_OK;
    }
    if (!echo_audio_is_ready()) {
        return ESP_ERR_INVALID_STATE;
    }

    echo_ha_callbacks_t cbs = {
        .on_play_audio = voice_on_play_audio,
        .on_tts_audio = voice_on_tts_audio,
        .ctx = NULL,
    };
    echo_ha_set_callbacks(&cbs);

    esp_err_t err = echo_audio_set_monitor(voice_monitor, NULL);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "could not install the microphone tap: %s", esp_err_to_name(err));
        return err;
    }
    err = echo_wakeword_register_callback(voice_on_wake, NULL);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "could not register the wake callback: %s", esp_err_to_name(err));
        return err;
    }
    err = echo_event_bus_subscribe(ECHO_EVT_HA_TTS_END, voice_on_tts_end, NULL);
    if (err != ESP_OK) {
        return err;
    }
    err = echo_event_bus_subscribe(ECHO_EVT_HA_STATUS, voice_on_ha_status, NULL);
    if (err != ESP_OK) {
        return err;
    }

    const esp_timer_create_args_t warmup_args = {
        .callback = &voice_warmup_cb,
        .arg = NULL,
        .dispatch_method = ESP_TIMER_TASK,
        .name = "voice_warmup",
        .skip_unhandled_events = true,
    };
    err = esp_timer_create(&warmup_args, &s_voice.warmup_timer);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "warm-up timer create failed: %s", esp_err_to_name(err));
        return err;
    }

    s_voice.noise_floor = SILENCE_RMS;
    s_voice.ready = true;
    ESP_LOGI(TAG, "voice loop ready (silence %d ms, max %d ms, follow-up %d ms, warm-up %d ms)",
             SILENCE_MS, UTTERANCE_MAX_MS, FOLLOWUP_TIMEOUT_MS, TTS_WARMUP_MS);
    return ESP_OK;
}

bool echo_voice_ready(void)
{
    return s_voice.ready;
}

/*
 * Priority order, not a state variable of its own: the flags below are already
 * the truth the rest of the loop acts on (suppression, capture routing), so a
 * second "current state" field would be one more thing to keep in sync. Speaking
 * comes before processing because a reply that starts streaming while the
 * utterance-end is still in flight is what the room is hearing.
 */
echo_voice_state_t echo_voice_state(void)
{
    if (!s_voice.ready) {
        return ECHO_VOICE_STATE_IDLE;
    }
    if (s_voice.listening) {
        return ECHO_VOICE_STATE_LISTENING;
    }
    if (s_voice.tts_active) {
        return ECHO_VOICE_STATE_SPEAKING;
    }
    /* The deadline is checked here too: the capture task is the writer, and it
     * can be a frame behind when the microphone is paused by the power policy. */
    if (s_voice.processing && esp_timer_get_time() < s_voice.processing_deadline_us) {
        return ECHO_VOICE_STATE_PROCESSING;
    }
    if (s_voice.followup_waiting) {
        return ECHO_VOICE_STATE_FOLLOWUP;
    }
    return ECHO_VOICE_STATE_IDLE;
}

#else /* !CONFIG_ECHO_VOICE_ENABLED */

esp_err_t echo_voice_init(void) { return ESP_ERR_INVALID_STATE; }
bool      echo_voice_ready(void) { return false; }
echo_voice_state_t echo_voice_state(void) { return ECHO_VOICE_STATE_IDLE; }

#endif /* CONFIG_ECHO_VOICE_ENABLED */
