/*
 * Echo-Cook event bus contract.
 *
 * All cross-component traffic goes through the default ESP-IDF event loop so that
 * producers (wake word, gesture driver, network client) never touch the display
 * or storage code directly. Handlers run on the event loop task, so they must not
 * block; hand work off to a dedicated task when it takes longer than a few ms.
 */
#pragma once

#include <stdint.h>

#include "esp_event.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Event base for every Echo-Cook event. */
ESP_EVENT_DECLARE_BASE(ECHO_EVENT);

/** Event identifiers posted on ECHO_EVENT. */
typedef enum {
    ECHO_EVT_BOOT_READY = 0,   /*!< Core services up (NVS + storage + event loop). No data.   */
    ECHO_EVT_WAKE_WORD,        /*!< Wake word detected. payload: echo_wake_word_t.            */
    ECHO_EVT_GESTURE,          /*!< Touch/swipe gesture. payload: echo_gesture_t.             */
    ECHO_EVT_UI_NAVIGATE,      /*!< Legacy: no producer since the recipe UI was removed.      */
    ECHO_EVT_RECIPE_SELECTED,  /*!< Legacy: no producer since the recipe UI was removed.      */
    ECHO_EVT_RECIPE_LOADED,    /*!< Legacy: no producer since the recipe UI was removed.      */
    ECHO_EVT_NET_STATUS,       /*!< Connectivity changed. payload: echo_net_status_t.         */
    ECHO_EVT_HA_STATUS,        /*!< Charlie server link changed. payload: echo_ha_status_t.   */
    ECHO_EVT_HA_TTS_START,     /*!< Assistant reply starts streaming. No data.                */
    ECHO_EVT_HA_TTS_END,       /*!< Assistant reply finished. payload: echo_ha_tts_t.        */
    ECHO_EVT_HA_TEXT,          /*!< Text pushed by the server. payload: echo_ha_text_t.       */
    ECHO_EVT_HA_WAKE_ACCURACY, /*!< Wake word threshold from the server. echo_ha_accuracy_t.  */
    ECHO_EVT_ERROR,            /*!< Recoverable failure. payload: echo_error_t.               */
    /* Sensors — appended so existing ids keep their values. */
    ECHO_EVT_TEMPERATURE,      /*!< Ambient sample. payload: echo_temperature_t.              */
    ECHO_EVT_AIR_GESTURE,      /*!< Air gesture. payload: echo_air_gesture_t.                 */
    /* Screen bundles — appended so existing ids keep their values. */
    ECHO_EVT_UI_BUNDLE_LOADED, /*!< Bundle parsed and cached. payload: echo_ui_bundle_t.      */
    ECHO_EVT_UI_PAGE_CHANGED,  /*!< A page became visible. payload: echo_ui_page_t.           */
    ECHO_EVT_UI_ACTION,        /*!< A widget action fired. payload: echo_ui_action_evt_t.      */
    /* Provisioning — appended so existing ids keep their values. */
    ECHO_EVT_WIFI_CONFIG_MODE, /*!< Setup AP up/down. payload: echo_wifi_config_t.            */
    /* OTA — appended so existing ids keep their values. */
    ECHO_EVT_OTA_REQUESTED,    /*!< Server asked to update. echo_ota owns the flash. No data. */
    /* Screen bundles — appended so existing ids keep their values. */
    ECHO_EVT_UI_RELOAD,        /*!< Charlie published a new bundle revision. No data.    */
    /* Kitchen timers — appended so existing ids keep their values. */
    ECHO_EVT_TIMERS,           /*!< Server pushed the live timers. payload: echo_timers_t. */
    ECHO_EVT_HA_DISPLAYS,      /*!< Server pushed a dashboard. payload: echo_ha_displays_t. */
    ECHO_EVT_MAX
} echo_event_id_t;

/** Which physical panel a UI command targets. */
typedef enum {
    ECHO_SCREEN_MAIN = 0,  /*!< 10.1" DSI panel (JD9365, 800x1280) - touch. */
    ECHO_SCREEN_AUX  = 1,  /*!< 3.5" SPI panel (320x480) - no touch.          */
} echo_screen_t;

/** Screens the UI knows about. Extend together with the LVGL screen registry. */
typedef enum {
    ECHO_UI_SCREEN_IDLE = 0,
    ECHO_UI_SCREEN_RECIPES,
    ECHO_UI_SCREEN_RECIPE_DETAIL,
    ECHO_UI_SCREEN_INGREDIENTS,
    ECHO_UI_SCREEN_SETTINGS,
} echo_ui_screen_t;

/** Payload of ECHO_EVT_WAKE_WORD. */
typedef struct {
    uint32_t score_permille; /*!< 0..1000 confidence reported by the engine. */
    int64_t  timestamp_us;   /*!< esp_timer_get_time() at detection.         */
} echo_wake_word_t;

/**
 * Gesture kinds; the touch driver normalises its raw events to these.
 *
 * The four swipe directions are shared with the PAJ7620U2 air sensor (a hand
 * moving up reports ECHO_GESTURE_SWIPE_UP); the remaining values only come from
 * the air sensor and are appended so existing values stay stable.
 */
typedef enum {
    ECHO_GESTURE_TAP = 0,
    ECHO_GESTURE_SWIPE_LEFT,
    ECHO_GESTURE_SWIPE_RIGHT,
    ECHO_GESTURE_SWIPE_UP,
    ECHO_GESTURE_SWIPE_DOWN,
    ECHO_GESTURE_FORWARD,          /*!< Hand pushed towards the sensor.   */
    ECHO_GESTURE_BACKWARD,         /*!< Hand pulled away from the sensor. */
    ECHO_GESTURE_CLOCKWISE,        /*!< Circle drawn clockwise.           */
    ECHO_GESTURE_COUNTERCLOCKWISE, /*!< Circle drawn anti-clockwise.      */
    ECHO_GESTURE_WAVE,             /*!< Left/right wave in one motion.    */
} echo_gesture_kind_t;

/** Payload of ECHO_EVT_GESTURE. Coordinates are in the touch panel's own pixels. */
typedef struct {
    echo_screen_t       screen;
    echo_gesture_kind_t kind;
    int32_t             x;
    int32_t             y;
} echo_gesture_t;

/** Payload of ECHO_EVT_UI_NAVIGATE. */
typedef struct {
    echo_screen_t   screen;
    echo_ui_screen_t target;
} echo_ui_cmd_t;

/** Payload of ECHO_EVT_NET_STATUS. */
typedef struct {
    bool connected;
    int8_t rssi;
} echo_net_status_t;

/**
 * Payload of ECHO_EVT_WIFI_CONFIG_MODE (echo_wifi).
 *
 * Posted when the station could not be provisioned/associated and the
 * configuration SoftAP is (de)activated. `active == false` with an empty
 * `ap_ssid` means the device left configuration mode (it associated, or the
 * feature is off).
 */
typedef struct {
    bool active;      /*!< True while the setup SoftAP is running.         */
    char ap_ssid[33]; /*!< SSID of the setup AP (empty when inactive).     */
    char ap_ip[16];   /*!< Setup AP address, e.g. "192.168.4.1".           */
} echo_wifi_config_t;

/** Payload of ECHO_EVT_HA_STATUS. */
typedef struct {
    bool connected;  /*!< WebSocket to the Charlie server is up. */
} echo_ha_status_t;

/** Payload of ECHO_EVT_HA_TTS_END. */
typedef struct {
    bool     follow_up;  /*!< Server asked to reopen the mic without a wake word. */
    uint32_t timeout_ms; /*!< Follow-up window from playAudio ("timeout"), 0 = use
                              the firmware default. */
} echo_ha_tts_t;

/** Payload of ECHO_EVT_HA_TEXT (``feedback`` / ``updateDisplays`` commands). */
typedef struct {
    uint8_t screen;   /*!< 0 = feedback display, otherwise the server's screen index. */
    char    text[96]; /*!< NUL-terminated UTF-8, truncated to fit the event queue.     */
} echo_ha_text_t;

/** Payload of ECHO_EVT_HA_WAKE_ACCURACY (``setWakeUpWordAccuracy`` command). */
typedef struct {
    uint16_t permille; /*!< Confidence threshold, 0..1000 (900 = 0.90). */
} echo_ha_accuracy_t;

/**
 * Payload of ECHO_EVT_TEMPERATURE (echo_sensors, 1 Hz-ish DHT22 polling).
 *
 * `valid == false` means the probe answered with a bad checksum or an
 * out-of-range value this period; the readings are then the last good ones, so
 * consumers can keep showing a stale value instead of blanking the screen.
 */
typedef struct {
    int32_t  milli_celsius;     /*!< 21500 = 21.5 degC.                            */
    uint16_t humidity_permille; /*!< 65500 = 65.5 %RH (DHT22 range 0..100 %RH).    */
    bool     valid;             /*!< False when this sample is stale.              */
} echo_temperature_t;

/**
 * Payload of ECHO_EVT_AIR_GESTURE (PAJ7620U2).
 *
 * `raw_flags` are the sensor's own flag bytes (registers 0x43 / 0x44) after a
 * gesture was detected, kept for diagnostics because the kind mapping is one
 * flag bit per gesture and firmware revisions differ slightly.
 */
typedef struct {
    echo_gesture_kind_t kind;         /*!< Decoded gesture.                        */
    int64_t             timestamp_us; /*!< esp_timer_get_time() at detection.      */
    uint8_t             raw_flags[2]; /*!< {register 0x43, register 0x44}.         */
} echo_air_gesture_t;

/** Payload of ECHO_EVT_ERROR. */
typedef struct {
    int32_t     code;         /*!< esp_err_t or a subsystem-specific code. */
    const char *component;    /*!< Static string owned by the producer.    */
} echo_error_t;

/** Payload of ECHO_EVT_UI_BUNDLE_LOADED. */
typedef struct {
    uint32_t rev;              /*!< Revision the device now holds.             */
    uint16_t pages;            /*!< Number of pages in the bundle.             */
    bool     from_cache;       /*!< True when served from SPIFFS, not HTTP.    */
} echo_ui_bundle_t;

/** Payload of ECHO_EVT_UI_PAGE_CHANGED. */
typedef struct {
    echo_screen_t screen;      /*!< Panel that switched.                       */
    char          page[32];    /*!< Page id now visible.                       */
} echo_ui_page_t;

/** Payload of ECHO_EVT_UI_ACTION. */
typedef struct {
    echo_screen_t screen;      /*!< Panel the widget lives on.                 */
    char          page[32];    /*!< Page id.                                   */
    char          widget[48];  /*!< Widget id, empty when the page fired it.   */
    char          action[64];  /*!< Action verb as written in the bundle.      */
} echo_ui_action_evt_t;

/** Most timers a single push carries (the panel shows a handful of cards). */
#define ECHO_TIMERS_MAX       6
/** Longest timer label carried in an ECHO_EVT_TIMERS payload, NUL included. */
#define ECHO_TIMER_LABEL_MAX  24

/** One timer in an ECHO_EVT_TIMERS payload. */
typedef struct {
    bool     live;         /*!< True = counting down; false = a finished ring. */
    char     label[ECHO_TIMER_LABEL_MAX]; /*!< Free label ("pates"); "" if none. */
    uint32_t remaining_ms; /*!< Live only: milliseconds left on the countdown. */
    uint32_t duration_ms;  /*!< Total delay the timer was set for.             */
} echo_timer_info_t;

/**
 * Payload of ECHO_EVT_TIMERS.
 *
 * The Charlie server pushes the kitchen timers over the WebSocket (they are in
 * memory on the brain, resolved by `skills/timers`); the panel keeps the last
 * push and prints it. `count` is the number of valid entries in `timers`, live
 * ones first. Kept small on purpose: the WebSocket bridge reassembles a text
 * frame in a 4 KB buffer (`echo_ha.cpp`).
 */
typedef struct {
    uint8_t           count; /*!< Entries used in `timers` (live first). */
    echo_timer_info_t timers[ECHO_TIMERS_MAX];
} echo_timers_t;

/** Most dashboard screens a single `updateDisplays` push carries. */
#define ECHO_DISP_SCREEN_MAX 4
/** Most text blocks one dashboard screen carries. */
#define ECHO_DISP_TEXT_MAX   8
/** Longest text carried in an ECHO_EVT_HA_DISPLAYS payload, NUL included. */
#define ECHO_DISP_TEXT_LEN   48

/** One absolutely-positioned text block of a dashboard screen. */
typedef struct {
    uint8_t ts;                 /*!< Server font multiplier (1..4).            */
    int16_t cx;                 /*!< Cursor x in panel px, 0 = flow layout.    */
    int16_t cy;                 /*!< Cursor y in panel px, 0 = flow layout.    */
    int16_t r;                  /*!< Rotation in degrees (kept, not rendered). */
    char    v[ECHO_DISP_TEXT_LEN];
} echo_ha_disp_text_t;

/** One screen of an ECHO_EVT_HA_DISPLAYS payload (`k` and its texts). */
typedef struct {
    uint8_t             screen; /*!< Server screen key `k`.               */
    uint8_t             count;  /*!< Entries used in `texts`.             */
    echo_ha_disp_text_t texts[ECHO_DISP_TEXT_MAX];
} echo_ha_disp_screen_t;

/**
 * Payload of ECHO_EVT_HA_DISPLAYS.
 *
 * The Charlie server pushes the dashboard it draws (`dashboard/screensUpdates`)
 * over the WebSocket: an array of screens, each `{ "k": <n>, "texts": [...] }`
 * with every text already placeholder-resolved and optionally positioned
 * (`cx`/`cy`) and sized (`ts`). The panel owns the rendering. Kept bounded so the
 * event-bus copy stays a couple of KB; the WebSocket bridge reassembles a text
 * frame in a 4 KB buffer (`echo_ha.cpp`).
 */
typedef struct {
    uint8_t               count; /*!< Entries used in `screens`. */
    echo_ha_disp_screen_t screens[ECHO_DISP_SCREEN_MAX];
} echo_ha_displays_t;

/**
 * @brief Create the default event loop. Safe to call twice (returns ESP_OK).
 */
esp_err_t echo_event_bus_init(void);

/** @brief Post an event with an optional copied payload. */
esp_err_t echo_event_bus_post(echo_event_id_t id, const void *data, size_t size);

/** @brief Post an event without payload. */
esp_err_t echo_event_bus_post_simple(echo_event_id_t id);

/** @brief Subscribe to one event id. */
esp_err_t echo_event_bus_subscribe(echo_event_id_t id, esp_event_handler_t handler, void *ctx);

/** @brief Subscribe to every event id on ECHO_EVENT. */
esp_err_t echo_event_bus_subscribe_all(esp_event_handler_t handler, void *ctx);

/** @brief Unsubscribe a handler. */
esp_err_t echo_event_bus_unsubscribe(echo_event_id_t id, esp_event_handler_t handler);

#ifdef __cplusplus
}
#endif
