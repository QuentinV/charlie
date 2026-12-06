/*
 * echo_audio facade: the capture task (continuous 16 kHz mono tap + optional
 * utterance tap) and the playback task (TTS streaming to the speaker).
 *
 * Two jobs, one I2S data path:
 *
 *   capture  opens the codec at ECHO_AUDIO_SAMPLE_RATE_HZ (16 kHz) and reads
 *            stereo frames, keeping the left slot (the ES8311 ADC = microphone).
 *            Every frame goes to the monitor callback; while an utterance capture
 *            is active it also goes to the sink callback.
 *   playback opens the codec at the requested rate (the server's TTS is 22050 Hz),
 *            raises PA_CTRL and streams the queued samples until the caller ends
 *            the turn. It holds the I/O lock for the whole turn, which parks the
 *            capture task: the two cannot share one codec at different rates and
 *            the wake word is suppressed during playback anyway.
 *
 * echo_audio_play() never blocks the caller: it expands mono to the stereo I2S
 * format and pushes it into a stream buffer that the playback task drains.
 */
#include "echo_audio.h"

#include "sdkconfig.h"

#if defined(CONFIG_ECHO_AUDIO_ENABLED)

#include <math.h>
#include <string.h>

#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/stream_buffer.h"
#include "freertos/task.h"

#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "nvs.h"

#include "echo_audio_internal.h"

static const char *TAG = "echo_audio";

#define CAPTURE_RATE_HZ       CONFIG_ECHO_AUDIO_SAMPLE_RATE_HZ
#define DEFAULT_TTS_RATE_HZ   22050
#define CAPTURE_FRAMES        320               /* 20 ms mono at 16 kHz             */
#define PLAY_FRAMES           256               /* scratch / receive granularity    */
#define TX_RING_BYTES         (64 * 1024)       /* ~0.75 s of TTS at 22050 Hz mono  */
#define PLAY_PUSH_TIMEOUT_MS  200
#define DRAIN_WAIT_MS         500
#define MAX_TURN_MS           30000
/* Both tasks run the whole codec/I2S chain on their own stack: the capture task
 * calls esp_codec_dev/i2s_channel_read (the I2S driver logs from there) plus the
 * wake-word and voice callbacks, and the playback task carries a 1 KB stereo
 * scratch through the write path. 4096 was too tight - the FreeRTOS canary
 * caught echo_audio_cap overrunning it right after the first playback turn - so
 * keep real margin and read the measured figure from AUDIO_HWM_LOG_PERIOD_MS. */
#define CAP_TASK_STACK        8192
#define CAP_TASK_PRIO         6
#define PLAY_TASK_STACK       8192
#define PLAY_TASK_PRIO        7

/* Bring-up diagnostic: log the free-stack low-water mark of both audio tasks
 * every N ms, sampled from the playback task's idle path. Set to 0 to compile
 * it out. */
#define AUDIO_HWM_LOG_PERIOD_MS 5000

static struct {
    bool  inited;
    bool  started;
    bool  ready;

    SemaphoreHandle_t cfg_lock;   /* guards the callbacks / capture state pointers */
    SemaphoreHandle_t io_lock;    /* serialises all codec + I2S access            */

    echo_audio_pcm_cb_t monitor;
    void               *monitor_ctx;

    echo_audio_pcm_cb_t sink;
    void               *sink_ctx;
    volatile bool       capture_active;
    int64_t             capture_deadline_us;

    StreamBufferHandle_t tx_ring;
    volatile bool        tx_end;
    volatile uint32_t    tx_rate;
    volatile bool        playback_active;

    TaskHandle_t cap_task;
    TaskHandle_t play_task;

    volatile bool preroll_pending;   /* flush the pre-roll on the next frame   */

    int           volume;            /* desired speaker volume, 0-100          */
    volatile bool volume_dirty;      /* set when volume must reach the codec   */
} s_audio = { .volume = CONFIG_ECHO_AUDIO_SPEAKER_VOLUME };

#if CONFIG_ECHO_AUDIO_CHANNEL_DIAG
/* One-shot per-channel level check: confirms which I2S slot carries the mic. */
static uint64_t s_diag_l_sumsq;
static uint64_t s_diag_r_sumsq;
static uint32_t s_diag_frames;
static bool     s_diag_done;
#endif

/* ------------------------------------------------------------------------- */
/* speaker volume                                                            */
/* ------------------------------------------------------------------------- */

/* The level the user wants, 0-100, applied on the codec's own schedule: the UI
 * never waits for the I/O lock (a playback turn holds it for seconds). The value
 * lives here so the header control, the audio tasks and the getter all read the
 * same number. */

#if CONFIG_ECHO_AUDIO_VOLUME_PERSIST
#define VOL_NVS_NAMESPACE "echo_audio"
#define VOL_NVS_KEY       "spk_vol"

/* Last stored level, or -1 when nothing valid is there (fresh device / bad
 * value), so the caller can fall back to the Kconfig default. */
static int volume_load(void)
{
    nvs_handle_t h;
    uint8_t v = 0;
    if (nvs_open(VOL_NVS_NAMESPACE, NVS_READONLY, &h) != ESP_OK) {
        return -1;
    }
    const esp_err_t err = nvs_get_u8(h, VOL_NVS_KEY, &v);
    nvs_close(h);
    return (err == ESP_OK && v <= 100) ? (int)v : -1;
}

static void volume_save(int v)
{
    nvs_handle_t h;
    if (nvs_open(VOL_NVS_NAMESPACE, NVS_READWRITE, &h) != ESP_OK) {
        return;
    }
    if (nvs_set_u8(h, VOL_NVS_KEY, (uint8_t)v) == ESP_OK) {
        (void)nvs_commit(h);
    }
    nvs_close(h);
}
#else
static int  volume_load(void) { return -1; }
static void volume_save(int v) { (void)v; }
#endif /* CONFIG_ECHO_AUDIO_VOLUME_PERSIST */

/* Push a pending change to the codec. The caller holds s_audio.io_lock, so this
 * never races the codec open/close path. */
static void volume_apply_locked(void)
{
    if (s_audio.volume_dirty) {
        echo_audio_platform_set_volume(s_audio.volume);
        s_audio.volume_dirty = false;
    }
}

/* Wake-word pre-roll: a rolling window of the most recent microphone audio,
 * sent ahead of the live utterance when the wake word fires. It mirrors the
 * ESP32HomeAssistant library, which seeds its capture buffer with the whole
 * inference window so the server sees (and validates) the wake-word audio. Written
 * and read by the capture task only, so no lock is needed. */
static int16_t *s_preroll;
static size_t   s_preroll_cap;    /* samples */
static size_t   s_preroll_write;
static size_t   s_preroll_filled;

static void preroll_push(const int16_t *pcm, size_t samples)
{
    if (s_preroll == NULL || s_preroll_cap == 0) {
        return;
    }
    for (size_t i = 0; i < samples; i++) {
        s_preroll[s_preroll_write] = pcm[i];
        s_preroll_write = (s_preroll_write + 1) % s_preroll_cap;
        if (s_preroll_filled < s_preroll_cap) {
            s_preroll_filled++;
        }
    }
}

/* Deliver the buffered window to the sink, oldest -> newest, in capture-sized
 * chunks so the VAD in the sink still sees whole 20 ms frames. */
static void preroll_deliver(echo_audio_pcm_cb_t sink, void *ctx, int16_t *scratch,
                            size_t scratch_frames)
{
    if (s_preroll == NULL || s_preroll_cap == 0 || s_preroll_filled == 0 ||
        scratch_frames == 0) {
        return;
    }
    size_t idx = (s_preroll_filled >= s_preroll_cap) ? s_preroll_write : 0;
    size_t remaining = s_preroll_filled;
    while (remaining > 0) {
        size_t chunk = remaining > scratch_frames ? scratch_frames : remaining;
        for (size_t i = 0; i < chunk; i++) {
            scratch[i] = s_preroll[idx];
            idx = (idx + 1) % s_preroll_cap;
        }
        sink(scratch, chunk, true, ctx);
        remaining -= chunk;
    }
}

/* ------------------------------------------------------------------------- */
/* capture task                                                              */
/* ------------------------------------------------------------------------- */

/* Frames to discard so a codec (re)open's ADC power-up spike never reaches the
 * pre-roll buffer, the wake gate (monitor) or the utterance. */
static uint32_t settle_frames_for(uint32_t ms)
{
    const uint32_t samples = (uint32_t)((uint64_t)ms * CAPTURE_RATE_HZ / 1000u);
    return (samples + CAPTURE_FRAMES - 1u) / CAPTURE_FRAMES;
}

static void capture_task(void *arg)
{
    (void)arg;
    /* Exactly one capture task exists, so keep the 1.9 KB of PCM scratch in .bss
     * instead of in this frame: the stack below it runs the codec/I2S read path
     * and the wake-word / voice callbacks, which is where the depth comes from. */
    static int16_t stereo[CAPTURE_FRAMES * 2];
    static int16_t mono[CAPTURE_FRAMES];
    uint32_t settle_left = 0;

    while (true) {
        /* The I/O lock also parks this task for the whole of a playback turn. */
        xSemaphoreTake(s_audio.io_lock, portMAX_DELAY);
        volume_apply_locked();
        /* Only (re)open when the codec is not already at the capture rate: a
         * playback turn leaves it at the TTS rate, so this is a no-op in the
         * steady state and the open path is never re-entered every iteration. */
        esp_err_t err = ESP_OK;
        if (echo_audio_platform_opened_rate() != CAPTURE_RATE_HZ) {
            err = echo_audio_platform_open(CAPTURE_RATE_HZ);
        }
        if (echo_audio_platform_take_reopened()) {
            /* A codec (re)open starts with a near-full-scale ADC spike; drop the
             * first frames rather than feed them to the ring / monitor / sink. */
            const uint32_t frames = settle_frames_for(CONFIG_ECHO_AUDIO_SETTLE_MS);
            if (frames > 0) {
                settle_left = frames;
                ESP_LOGI(TAG, "codec (re)opened: discarding %u settle frame(s)",
                         (unsigned)frames);
            }
        }
        if (err == ESP_OK) {
            err = echo_audio_platform_read(stereo, CAPTURE_FRAMES);
        }
        xSemaphoreGive(s_audio.io_lock);

        if (err != ESP_OK) {
            vTaskDelay(pdMS_TO_TICKS(20));
            continue;
        }

        if (settle_left > 0) {
            settle_left--;
            continue;   /* discard the settle frame */
        }

#if CONFIG_ECHO_AUDIO_CHANNEL_DIAG
        if (!s_diag_done) {
            for (size_t i = 0; i < CAPTURE_FRAMES; i++) {
                const int32_t l = stereo[i * 2];
                const int32_t r = stereo[i * 2 + 1];
                s_diag_l_sumsq += (uint64_t)(l * l);
                s_diag_r_sumsq += (uint64_t)(r * r);
            }
            s_diag_frames += CAPTURE_FRAMES;
            if (s_diag_frames >= CAPTURE_RATE_HZ) {   /* ~1 s */
                const double l_rms = sqrt((double)s_diag_l_sumsq / (double)s_diag_frames);
                const double r_rms = sqrt((double)s_diag_r_sumsq / (double)s_diag_frames);
                ESP_LOGI(TAG, "channel diag: left RMS %.0f, right RMS %.0f "
                              "(the microphone is the louder slot)",
                         l_rms, r_rms);
                s_diag_done = true;
            }
        }
#endif

        for (size_t i = 0; i < CAPTURE_FRAMES; i++) {
            mono[i] = stereo[i * 2];   /* left slot = ES8311 ADC (microphone) */
        }

        /* Always keep the rolling pre-roll window current, whether or not a
         * capture is active, so a wake word can be sent with its own audio. */
        preroll_push(mono, CAPTURE_FRAMES);

        xSemaphoreTake(s_audio.cfg_lock, portMAX_DELAY);
        echo_audio_pcm_cb_t monitor = s_audio.monitor;
        void *monitor_ctx = s_audio.monitor_ctx;
        const bool capturing = s_audio.capture_active;
        echo_audio_pcm_cb_t sink = capturing ? s_audio.sink : NULL;
        void *sink_ctx = s_audio.sink_ctx;
        const bool expired = capturing && s_audio.capture_deadline_us != 0 &&
                             esp_timer_get_time() >= s_audio.capture_deadline_us;
        xSemaphoreGive(s_audio.cfg_lock);

        if (monitor != NULL) {
            monitor(mono, CAPTURE_FRAMES, false, monitor_ctx);
        }
        if (sink != NULL) {
            if (s_audio.preroll_pending) {
                /* First frame of a new utterance: send the buffered wake-word
                 * window first (oldest -> newest), flagged as pre-roll so the
                 * consumer does not run its voice-activity logic on it. The
                 * current frame is already in the buffer, so it is not sent
                 * twice. */
                s_audio.preroll_pending = false;
                preroll_deliver(sink, sink_ctx, mono, CAPTURE_FRAMES);
            } else {
                sink(mono, CAPTURE_FRAMES, false, sink_ctx);
            }
        }
        if (expired) {
            /* Safety cap reached; the sink (echo_voice) usually ends earlier. */
            echo_audio_capture_stop();
        }
    }
}

#if AUDIO_HWM_LOG_PERIOD_MS > 0
/*
 * Report the lowest free-stack marks of the two audio tasks. Sampled from the
 * playback task's idle path so the measurement never runs on the deeper capture
 * stack it is measuring. uxTaskGetStackHighWaterMark() counts StackType_t words.
 */
static void audio_log_stack_watermarks(void)
{
    static uint32_t last_ms;
    const uint32_t now_ms = (uint32_t)(esp_timer_get_time() / 1000);
    if (last_ms != 0 && (now_ms - last_ms) < AUDIO_HWM_LOG_PERIOD_MS) {
        return;
    }
    last_ms = now_ms;

    if (s_audio.cap_task != NULL) {
        const UBaseType_t free_words = uxTaskGetStackHighWaterMark(s_audio.cap_task);
        ESP_LOGI(TAG, "stack: %u B of %u B still free (echo_audio_cap lowest mark)",
                 (unsigned)(free_words * sizeof(StackType_t)), (unsigned)CAP_TASK_STACK);
    }
    if (s_audio.play_task != NULL) {
        const UBaseType_t free_words = uxTaskGetStackHighWaterMark(s_audio.play_task);
        ESP_LOGI(TAG, "stack: %u B of %u B still free (echo_audio_ply lowest mark)",
                 (unsigned)(free_words * sizeof(StackType_t)), (unsigned)PLAY_TASK_STACK);
    }
}
#endif /* AUDIO_HWM_LOG_PERIOD_MS > 0 */

/* ------------------------------------------------------------------------- */
/* playback task                                                             */
/* ------------------------------------------------------------------------- */

static void playback_task(void *arg)
{
    (void)arg;
    int16_t stereo[PLAY_FRAMES * 2];
    bool active = false;
    int64_t turn_start_us = 0;

    while (true) {
        size_t got = xStreamBufferReceive(s_audio.tx_ring, stereo, sizeof(stereo),
                                          pdMS_TO_TICKS(DRAIN_WAIT_MS));

        if (!active) {
            if (got == 0) {
#if AUDIO_HWM_LOG_PERIOD_MS > 0
                audio_log_stack_watermarks();
#endif
                continue;   /* nothing queued yet */
            }
            /* Start a turn: take the I/O lock for its whole duration so the
             * capture task cannot flip the codec rate underneath us. */
            xSemaphoreTake(s_audio.io_lock, portMAX_DELAY);
            volume_apply_locked();
            const uint32_t rate = s_audio.tx_rate ? s_audio.tx_rate : DEFAULT_TTS_RATE_HZ;
            if (echo_audio_platform_open(rate) != ESP_OK) {
                xSemaphoreGive(s_audio.io_lock);
                continue;
            }
            echo_audio_platform_pa(true);
            s_audio.playback_active = true;
            active = true;
            turn_start_us = esp_timer_get_time();
            ESP_LOGI(TAG, "playback turn start (%u Hz, ring free %u B)", (unsigned)rate,
                     (unsigned)xStreamBufferSpacesAvailable(s_audio.tx_ring));
            (void)echo_audio_platform_write(stereo, got / (2 * sizeof(int16_t)));
            continue;
        }

        if (got > 0) {
            volume_apply_locked();   /* follow a change made mid-turn */
            (void)echo_audio_platform_write(stereo, got / (2 * sizeof(int16_t)));
            continue;
        }

        /* Queue drained for DRAIN_WAIT_MS: finish only when the caller ended the
         * turn, or when a stuck turn exceeded its hard cap. */
        const bool timed_out = (esp_timer_get_time() - turn_start_us) >
                               (int64_t)MAX_TURN_MS * 1000;
        if (!s_audio.tx_end && !timed_out) {
            continue;
        }
        echo_audio_platform_pa(false);
        s_audio.playback_active = false;
        active = false;
        ESP_LOGI(TAG, "playback turn end");
        xSemaphoreGive(s_audio.io_lock);
    }
}

/* ------------------------------------------------------------------------- */
/* public API                                                                */
/* ------------------------------------------------------------------------- */

esp_err_t echo_audio_init(void)
{
    if (s_audio.inited) {
        return s_audio.ready ? ESP_OK : ESP_ERR_NOT_FOUND;
    }

    s_audio.cfg_lock = xSemaphoreCreateMutex();
    s_audio.io_lock = xSemaphoreCreateMutex();
    if (s_audio.cfg_lock == NULL || s_audio.io_lock == NULL) {
        return ESP_ERR_NO_MEM;
    }
    s_audio.inited = true;

    esp_err_t err = echo_audio_platform_init();
    s_audio.ready = (err == ESP_OK);

    /* Prefer the persisted level over the factory Kconfig value. The codec is not
     * open yet, so this only records the value; the first open applies it. */
    const int stored = volume_load();
    s_audio.volume = (stored >= 0) ? stored : CONFIG_ECHO_AUDIO_SPEAKER_VOLUME;
    echo_audio_platform_set_volume(s_audio.volume);
    s_audio.volume_dirty = false;
    return err;
}

esp_err_t echo_audio_start(void)
{
    if (!s_audio.ready) {
        return ESP_ERR_INVALID_STATE;
    }
    if (s_audio.started) {
        return ESP_OK;
    }

    s_audio.tx_ring = xStreamBufferCreate(TX_RING_BYTES, 1);
    if (s_audio.tx_ring == NULL) {
        return ESP_ERR_NO_MEM;
    }
    if (xTaskCreate(capture_task, "echo_audio_cap", CAP_TASK_STACK, NULL, CAP_TASK_PRIO,
                    &s_audio.cap_task) != pdPASS) {
        vStreamBufferDelete(s_audio.tx_ring);
        s_audio.tx_ring = NULL;
        return ESP_ERR_NO_MEM;
    }
    if (xTaskCreate(playback_task, "echo_audio_ply", PLAY_TASK_STACK, NULL, PLAY_TASK_PRIO,
                    &s_audio.play_task) != pdPASS) {
        vTaskDelete(s_audio.cap_task);
        s_audio.cap_task = NULL;
        vStreamBufferDelete(s_audio.tx_ring);
        s_audio.tx_ring = NULL;
        return ESP_ERR_NO_MEM;
    }

#if CONFIG_ECHO_AUDIO_PREROLL_MS > 0
    /* Wake-word pre-roll buffer (see preroll_push/deliver). PSRAM first: it is
     * ~32 KB and only touched once per 20 ms frame; internal RAM as fallback. */
    s_preroll_cap = (size_t)CAPTURE_RATE_HZ * (CONFIG_ECHO_AUDIO_PREROLL_MS) / 1000;
    s_preroll = (int16_t *)heap_caps_malloc(s_preroll_cap * sizeof(int16_t),
                                            MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (s_preroll == NULL) {
        s_preroll = (int16_t *)heap_caps_malloc(s_preroll_cap * sizeof(int16_t),
                                                MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    }
    if (s_preroll == NULL) {
        ESP_LOGW(TAG, "pre-roll buffer (%u B) unavailable: utterances start at the wake",
                 (unsigned)(s_preroll_cap * sizeof(int16_t)));
        s_preroll_cap = 0;
    } else {
        ESP_LOGI(TAG, "wake-word pre-roll: %d ms", CONFIG_ECHO_AUDIO_PREROLL_MS);
    }
#endif

    s_audio.started = true;
    ESP_LOGI(TAG, "capture started at %d Hz mono", CAPTURE_RATE_HZ);
    return ESP_OK;
}

esp_err_t echo_audio_stop(void)
{
    if (!s_audio.started) {
        return ESP_OK;
    }
    s_audio.started = false;

    if (s_audio.cap_task != NULL) {
        vTaskDelete(s_audio.cap_task);
        s_audio.cap_task = NULL;
    }
    if (s_audio.play_task != NULL) {
        vTaskDelete(s_audio.play_task);
        s_audio.play_task = NULL;
    }
    echo_audio_platform_pa(false);
    echo_audio_platform_close();
    if (s_audio.tx_ring != NULL) {
        vStreamBufferDelete(s_audio.tx_ring);
        s_audio.tx_ring = NULL;
    }
    if (s_preroll != NULL) {
        heap_caps_free(s_preroll);
        s_preroll = NULL;
    }
    s_preroll_cap = 0;
    s_preroll_write = 0;
    s_preroll_filled = 0;
    s_audio.preroll_pending = false;
    s_audio.capture_active = false;
    s_audio.playback_active = false;
    return ESP_OK;
}

bool echo_audio_is_ready(void)
{
    return s_audio.ready;
}

esp_err_t echo_audio_set_monitor(echo_audio_pcm_cb_t cb, void *ctx)
{
    if (!s_audio.inited) {
        return ESP_ERR_INVALID_STATE;
    }
    xSemaphoreTake(s_audio.cfg_lock, portMAX_DELAY);
    s_audio.monitor = cb;
    s_audio.monitor_ctx = ctx;
    xSemaphoreGive(s_audio.cfg_lock);
    return ESP_OK;
}

esp_err_t echo_audio_capture_start(echo_audio_pcm_cb_t sink, void *ctx, uint32_t max_ms,
                                   bool preroll)
{
    if (!s_audio.started) {
        return ESP_ERR_INVALID_STATE;
    }
    if (sink == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    xSemaphoreTake(s_audio.cfg_lock, portMAX_DELAY);
    s_audio.sink = sink;
    s_audio.sink_ctx = ctx;
    s_audio.capture_deadline_us =
        max_ms ? esp_timer_get_time() + (int64_t)max_ms * 1000 : 0;
    s_audio.capture_active = true;
    /* Only a fresh wake-word turn carries the buffered wake-word window; a
     * conversation follow-up records just its own speech. */
    s_audio.preroll_pending = preroll && (s_preroll != NULL);
    xSemaphoreGive(s_audio.cfg_lock);
    return ESP_OK;
}

esp_err_t echo_audio_capture_stop(void)
{
    if (s_audio.cfg_lock == NULL) {
        return ESP_OK;
    }
    xSemaphoreTake(s_audio.cfg_lock, portMAX_DELAY);
    s_audio.capture_active = false;
    s_audio.capture_deadline_us = 0;
    s_audio.sink = NULL;
    s_audio.sink_ctx = NULL;
    xSemaphoreGive(s_audio.cfg_lock);
    return ESP_OK;
}

bool echo_audio_capture_active(void)
{
    return s_audio.capture_active;
}

esp_err_t echo_audio_play(const int16_t *pcm, size_t samples, uint32_t sample_rate_hz)
{
    if (pcm == NULL || samples == 0) {
        return ESP_ERR_INVALID_ARG;
    }
    if (!s_audio.started) {
        return ESP_ERR_INVALID_STATE;
    }

    /* Note the rate before pushing so the playback task picks it up on its first
     * frame of the turn, and clear the end-of-turn flag: new audio means the turn
     * is not over (echo_audio_play_end() is what ends it). */
    s_audio.tx_rate = sample_rate_hz ? sample_rate_hz : DEFAULT_TTS_RATE_HZ;
    s_audio.tx_end = false;

    int16_t stereo[PLAY_FRAMES * 2];
    size_t done = 0;
    while (done < samples) {
        size_t chunk = samples - done;
        if (chunk > PLAY_FRAMES) {
            chunk = PLAY_FRAMES;
        }
        for (size_t i = 0; i < chunk; i++) {
            stereo[i * 2]     = pcm[done + i];   /* mono -> both I2S slots */
            stereo[i * 2 + 1] = pcm[done + i];
        }
        const size_t bytes = chunk * 2 * sizeof(int16_t);
        const size_t sent = xStreamBufferSend(s_audio.tx_ring, stereo, bytes,
                                              pdMS_TO_TICKS(PLAY_PUSH_TIMEOUT_MS));
        if (sent < bytes) {
            ESP_LOGW(TAG, "playback queue full, dropped %u of %u bytes (ring free %u B)",
                     (unsigned)(bytes - sent), (unsigned)bytes,
                     (unsigned)xStreamBufferSpacesAvailable(s_audio.tx_ring));
        }
        done += chunk;
    }
    return ESP_OK;
}

esp_err_t echo_audio_play_end(void)
{
    s_audio.tx_end = true;
    return ESP_OK;
}

esp_err_t echo_audio_play_tone(uint16_t freq_hz, uint32_t duration_ms)
{
    if (!s_audio.started) {
        return ESP_ERR_INVALID_STATE;
    }
    if (freq_hz == 0 || duration_ms == 0) {
        return ESP_ERR_INVALID_ARG;
    }

    const uint32_t rate = CAPTURE_RATE_HZ;
    const uint32_t total = (uint32_t)((uint64_t)rate * duration_ms / 1000ULL);
    if (total == 0) {
        return ESP_ERR_INVALID_ARG;
    }

    int16_t *pcm = (int16_t *)heap_caps_malloc(total * sizeof(int16_t), MALLOC_CAP_INTERNAL);
    if (pcm == NULL) {
        return ESP_ERR_NO_MEM;
    }

    /* A short linear fade in/out avoids the click a hard-edged tone makes. */
    uint32_t fade = rate / 100;   /* 10 ms */
    if (fade > total / 2) {
        fade = total / 2;
    }
    const double two_pi = 6.283185307179586;
    const double step = two_pi * (double)freq_hz / (double)rate;
    const double amp = 12000.0;   /* ~-9 dBFS, comfortable on the NS4150B */
    for (uint32_t i = 0; i < total; i++) {
        double env = 1.0;
        if (fade > 0) {
            if (i < fade) {
                env = (double)i / (double)fade;
            } else if (i >= total - fade) {
                env = (double)(total - 1 - i) / (double)fade;
            }
        }
        pcm[i] = (int16_t)(sin(step * (double)i) * env * amp);
    }

    esp_err_t err = echo_audio_play(pcm, total, rate);
    heap_caps_free(pcm);
    if (err != ESP_OK) {
        return err;
    }
    return echo_audio_play_end();
}

bool echo_audio_playback_active(void)
{
    return s_audio.playback_active;
}

esp_err_t echo_audio_set_volume(int volume_0_100)
{
    if (!s_audio.inited) {
        return ESP_ERR_INVALID_STATE;
    }
    if (volume_0_100 < 0) {
        volume_0_100 = 0;
    } else if (volume_0_100 > 100) {
        volume_0_100 = 100;
    }
    if (volume_0_100 == s_audio.volume) {
        return ESP_OK;
    }
    s_audio.volume = volume_0_100;
    s_audio.volume_dirty = true;
    /* Apply now when the audio path is idle; otherwise the capture or playback
     * task picks the change up on its next lock hold. Never block the caller. */
    if (s_audio.io_lock != NULL &&
        xSemaphoreTake(s_audio.io_lock, 0) == pdTRUE) {
        volume_apply_locked();
        xSemaphoreGive(s_audio.io_lock);
    }
    volume_save(s_audio.volume);
    return ESP_OK;
}

int echo_audio_get_volume(void)
{
    return s_audio.volume;
}

void echo_audio_pa_enable(bool on)
{
    echo_audio_platform_pa(on);
}

#else /* !CONFIG_ECHO_AUDIO_ENABLED */

esp_err_t echo_audio_init(void)  { return ESP_ERR_INVALID_STATE; }
esp_err_t echo_audio_start(void) { return ESP_ERR_INVALID_STATE; }
esp_err_t echo_audio_stop(void)  { return ESP_OK; }
bool      echo_audio_is_ready(void) { return false; }
esp_err_t echo_audio_set_monitor(echo_audio_pcm_cb_t cb, void *ctx) { (void)cb; (void)ctx; return ESP_ERR_INVALID_STATE; }
esp_err_t echo_audio_capture_start(echo_audio_pcm_cb_t sink, void *ctx, uint32_t max_ms, bool preroll) { (void)sink; (void)ctx; (void)max_ms; (void)preroll; return ESP_ERR_INVALID_STATE; }
esp_err_t echo_audio_capture_stop(void) { return ESP_OK; }
bool      echo_audio_capture_active(void) { return false; }
esp_err_t echo_audio_play(const int16_t *pcm, size_t samples, uint32_t sample_rate_hz) { (void)pcm; (void)samples; (void)sample_rate_hz; return ESP_ERR_INVALID_STATE; }
esp_err_t echo_audio_play_end(void) { return ESP_OK; }
esp_err_t echo_audio_play_tone(uint16_t freq_hz, uint32_t duration_ms) { (void)freq_hz; (void)duration_ms; return ESP_ERR_INVALID_STATE; }
bool      echo_audio_playback_active(void) { return false; }
esp_err_t echo_audio_set_volume(int volume_0_100) { (void)volume_0_100; return ESP_ERR_INVALID_STATE; }
int       echo_audio_get_volume(void) { return 0; }
void      echo_audio_pa_enable(bool on) { (void)on; }

#endif /* CONFIG_ECHO_AUDIO_ENABLED */



