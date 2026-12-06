/*
 * Touch input for the 10.1" DSI panel only. The 3.5" SPI module has no touch
 * controller, so nothing here applies to ECHO_DISPLAY_AUX.
 *
 * The Waveshare JD9365 driver installs the legacy I2C driver on I2C_NUM_1
 * (SDA=GPIO7, SCL=GPIO8, 100 kHz) for its power-on sequence and never releases
 * it. That bus is shared by the capacitive touch controller (GT911 / GT9271,
 * register-compatible), so this file talks to the port that is already
 * installed instead of calling i2c_driver_install() again — a second install on
 * the same port would fail.
 *
 * The controller's 7-bit address is 0x5D or 0x14 depending on how the module
 * straps its INT/RST lines. Kconfig selects the primary address; the other is
 * probed as a fallback on the first read.
 */
#include "echo_display_internal.h"

#include <stdint.h>
#include <string.h>

#include "driver/i2c.h"
#include "esp_check.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sdkconfig.h"

#ifdef CONFIG_ECHO_DISPLAY_TOUCH_ENABLED

#include "echo_display.h"
#include "echo_events.h"

static const char *TAG = "echo_touch";

/* GT911 register map (same for GT9271). */
#define GT_REG_STATUS       0x814E /* bit7 = buffer ready, bits0-3 = point count */
/* First point, as this module lays it out at 0x8150: x_lo, x_hi, y_lo, y_hi,
 * size_lo, size_hi, reserved, reserved. There is *no* track-id byte in front of
 * it and both pairs are little endian; the layout the GT911 datasheet documents
 * (id, x_hi, x_lo, y_hi, y_lo) does not hold here, and reading it that way is
 * what put every touch hundreds of pixels off the finger. See gt_poll(). */
#define GT_REG_POINT1       0x8150
#define GT_POINT_BYTES      8
/* Identity and configuration, logged once at init: a touch that always reports
 * the same point is nearly always a controller without a loaded config, and
 * these are the registers that tell the two apart. */
#define GT_REG_PRODUCT_ID   0x8140 /* 4 bytes ASCII: "911\0", "9271", "9147" ... */
#define GT_REG_CONFIG_VER   0x8040 /* 0 when no configuration has been loaded */
#define GT_REG_X_OUT_MAX    0x8048 /* X output max, 2 bytes little endian */
#define GT_REG_Y_OUT_MAX    0x804A /* Y output max, 2 bytes little endian */
/* Status byte followed by point 1, the window some drivers read, kept to catch
 * a layout offset in the dump below. It starts at the status register itself:
 * the dump's first byte is the status (0x81 on a contact), the second the
 * reserved byte at 0x814F, and the point only begins at 0x8150. Starting one
 * byte later is exactly the shift that hid the parse bug for so long. */
#define GT_REG_WINDOW       0x814E
#define GT_WINDOW_BYTES     10

#define TOUCH_I2C_PORT      I2C_NUM_1
#define TOUCH_I2C_TIMEOUT   pdMS_TO_TICKS(50)
#define TOUCH_POLL_MS       20
#define TOUCH_TASK_STACK    4096
#define TOUCH_TASK_PRIO     4

/* A drag shorter than this is a tap; a longer one becomes a swipe. */
#define TOUCH_TAP_MAX_MS    350
#define TOUCH_SWIPE_MIN_PX  60

static TaskHandle_t s_task;
static bool s_ready;
static uint8_t s_addr = CONFIG_ECHO_DISPLAY_TOUCH_I2C_ADDR;

/* Last frame as the controller sent it, kept for the once-per-contact log. */
static uint8_t s_last_status;
static uint8_t s_last_point[GT_POINT_BYTES];
static uint8_t s_last_window[GT_WINDOW_BYTES];
static bool    s_last_window_valid;

/*
 * What the LVGL pointer indev reads: a queue of *edges*, not the latest sample.
 * LVGL samples the pointer once per lv_timer_handler() call, from the same task
 * that repaints the panel, and a full 800x1280 frame is converted pixel by
 * pixel in software (see echo_display_dsi.cpp). A press that happens while a
 * repaint is in flight is therefore never sampled - and with a single latched
 * sample the following release overwrote it, so the tap vanished without
 * leaving a trace above the driver. Here every press and every release waits
 * until LVGL has actually read it. Written by the touch task, read by the UI
 * task, so both sides take the spinlock.
 */
#define TOUCH_EDGE_QUEUE 8

static portMUX_TYPE s_point_mux = portMUX_INITIALIZER_UNLOCKED;
static echo_touch_point_t s_edge[TOUCH_EDGE_QUEUE]; /* pending transitions */
static uint8_t s_edge_head;                        /* next one for LVGL */
static uint8_t s_edge_tail;                        /* next free slot */
static uint8_t s_edge_count;
static echo_touch_point_t s_state;                 /* last state handed out */

/* Contact tracking, used only to classify tap vs. swipe on release. */
static struct {
    bool active;
    int start_x;
    int start_y;
    int last_x;
    int last_y;
    TickType_t start_ticks;
} s_track;

/* Read `len` bytes starting at 16-bit register `reg` into buf. */
static esp_err_t gt_read(uint16_t reg, uint8_t *buf, size_t len)
{
    const uint8_t reg_bytes[2] = { (uint8_t)(reg >> 8), (uint8_t)(reg & 0xFF) };
    return i2c_master_write_read_device(TOUCH_I2C_PORT, s_addr, reg_bytes,
                                        sizeof(reg_bytes), buf, len, TOUCH_I2C_TIMEOUT);
}

static esp_err_t gt_write_u8(uint16_t reg, uint8_t value)
{
    const uint8_t payload[3] = { (uint8_t)(reg >> 8), (uint8_t)(reg & 0xFF), value };
    return i2c_master_write_to_device(TOUCH_I2C_PORT, s_addr, payload, sizeof(payload),
                                      TOUCH_I2C_TIMEOUT);
}

/* Probe the configured address, then the alternate strap address. */
static esp_err_t gt_probe(void)
{
    uint8_t status = 0;
    esp_err_t err = gt_read(GT_REG_STATUS, &status, 1);
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "touch controller at 0x%02X", s_addr);
        return ESP_OK;
    }
    const uint8_t alternate = (s_addr == 0x5D) ? 0x14 : 0x5D;
    ESP_LOGW(TAG, "no ACK at 0x%02X (%s), probing 0x%02X", s_addr, esp_err_to_name(err),
             alternate);
    s_addr = alternate;
    err = gt_read(GT_REG_STATUS, &status, 1);
    if (err == ESP_OK) {
        ESP_LOGI(TAG, "touch controller at 0x%02X", s_addr);
        return ESP_OK;
    }
    ESP_LOGE(TAG, "touch controller not found on I2C%d", TOUCH_I2C_PORT);
    return err;
}

/* ------------------------------------------------- the coordinate space */

/*
 * The controller's coordinate space is its own: the module vendor configures the
 * range, and on this panel it does not match the display. A tap on the display's
 * bottom-left corner reads (245,1045) and one on the top-right reads (789,14) —
 * not (0,1279) and (799,0). The raw space is offset *and* compressed inside the
 * panel, so passing the values straight through puts every touch tens to
 * hundreds of pixels away from the finger, and an out-of-range tap used to be
 * clamped onto the panel corner: a press on a widget nobody had touched.
 *
 * So the mapping is explicit, in this order:
 *   1. axis order  - swap when the controller announces a landscape range for a
 *                    portrait panel (a GT911 configured for 1280x800 reports x
 *                    along the display's y). Kconfig can force a swap.
 *   2. calibration - the raw values of the display's top-left and bottom-right
 *                    corners, scaled linearily. With no calibration the
 *                    announced range is used, and with neither of the two the
 *                    value is passed through unchanged.
 *   3. validity    - a value too far outside the span is *dropped*, not clamped:
 *                    a dropped contact is nothing, a clamped one is a tap on the
 *                    wrong widget (see touch_map(), defined below).
 *
 * The decision made at boot is logged as "touch map:".
 */

/* The controller's announced output range, read once at boot; 0 = unknown. */
static uint16_t s_ctrl_x_max;
static uint16_t s_ctrl_y_max;

/* Axis order decided at boot: a swap means the raw y feeds the display's x. */
static bool s_swap_xy;

/* Warn once about a contact outside the space, not once per finger. */
static bool s_space_warned;

#define TOUCH_CAL_X_READY \
    (CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MAX > CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MIN)
#define TOUCH_CAL_Y_READY \
    (CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MAX > CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MIN)
#define TOUCH_CAL_READY (TOUCH_CAL_X_READY && TOUCH_CAL_Y_READY)

/* --------------------------------------------- where the scale comes from */

/* Which raw -> pixel source the mapping uses, decided once at boot. */
typedef enum {
    TOUCH_MAP_CAL = 0,    /* the CAL_* config values */
    TOUCH_MAP_ANNOUNCED,  /* the range the controller announces */
    TOUCH_MAP_RAW,        /* nothing known: a raw count is a pixel */
} touch_map_source_t;

static touch_map_source_t s_map_source = TOUCH_MAP_RAW;

/* Warned once each: a scale that does not fit says so instead of silently
 * clamping, which is how "every tap lands on a corner, no button reacts" used
 * to stay invisible in the log. */
static bool s_clamp_warned;
static bool s_announced_short_warned;

/*
 * Does one calibrated axis fit the range the controller announces? A box that
 * sticks out of that range, or covers under three quarters of it, cannot be
 * this panel's calibration: it was measured on another module, or while a
 * mirror/swap option was set. Such a box does more than shift taps -- it clamps
 * the ones past its edge onto a corner, and a corner is page background, so no
 * widget ever receives a click.
 */
static bool cal_axis_fits(int cal_min, int cal_max, int announced)
{
    if (announced <= 0) {
        return true; /* nothing to compare with: keep the values */
    }
    if (cal_max > announced) {
        return false;
    }
    return (int64_t)(cal_max - cal_min) * 4 >= (int64_t)announced * 3;
}

static void decide_map_source(void)
{
    if (TOUCH_CAL_READY) {
        /* With a swapped axis the CAL values would have to be compared against
         * the other range, so there is nothing to check: keep trusting them. */
        if (s_swap_xy ||
            (cal_axis_fits(CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MIN,
                           CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MAX, s_ctrl_x_max) &&
             cal_axis_fits(CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MIN,
                           CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MAX, s_ctrl_y_max))) {
            s_map_source = TOUCH_MAP_CAL;
            return;
        }
        ESP_LOGW(TAG,
                 "ignoring the CAL_* calibration (x %d..%d y %d..%d): it does not fit the "
                 "announced range x<=%u y<=%u and would clamp every tap onto a corner",
                 (int)CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MIN,
                 (int)CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MAX,
                 (int)CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MIN,
                 (int)CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MAX,
                 (unsigned)s_ctrl_x_max, (unsigned)s_ctrl_y_max);
    }
    s_map_source =
        (s_ctrl_x_max > 0 && s_ctrl_y_max > 0) ? TOUCH_MAP_ANNOUNCED : TOUCH_MAP_RAW;
}

static const char *map_source_text(void)
{
    switch (s_map_source) {
    case TOUCH_MAP_CAL:
        return "calibrated corners";
    case TOUCH_MAP_ANNOUNCED:
        return "announced range";
    default:
        return "raw counts as pixels";
    }
}

/* A `bool default n` Kconfig symbol is *undefined* in sdkconfig.h when off, so
 * the mirror options can only be tested with #if, never as a C expression. */
#if CONFIG_ECHO_DISPLAY_TOUCH_MIRROR_X && CONFIG_ECHO_DISPLAY_TOUCH_MIRROR_Y
#define TOUCH_MIRROR_TEXT ", mirror x and y"
#elif CONFIG_ECHO_DISPLAY_TOUCH_MIRROR_X
#define TOUCH_MIRROR_TEXT ", mirror x"
#elif CONFIG_ECHO_DISPLAY_TOUCH_MIRROR_Y
#define TOUCH_MIRROR_TEXT ", mirror y"
#else
#define TOUCH_MIRROR_TEXT ""
#endif

/* Does the announced range describe the panel seen from the side? */
static bool range_is_transposed(void)
{
    if (s_ctrl_x_max == 0 || s_ctrl_y_max == 0) {
        return false;
    }
    const bool controller_portrait = s_ctrl_y_max > s_ctrl_x_max;
    const bool panel_portrait = ECHO_DISPLAY_MAIN_V_RES > ECHO_DISPLAY_MAIN_H_RES;
    return controller_portrait != panel_portrait;
}

/*
 * What is actually on the bus, logged once: the product id, the configuration
 * version, the coordinate range the controller announces, and how a raw point
 * becomes a pixel. A GT9xx with no loaded configuration answers 0xFF in the
 * coordinate fields, which the mapping now drops instead of clamping onto a
 * corner — "every touch is the same point" is what a missing configuration looks
 * like from outside.
 */
static void gt_log_identity(void)
{
    uint8_t id[4] = {0};
    uint8_t version = 0;
    uint8_t range[4] = {0};
    char    ascii[5] = "????";

    const bool have_id = gt_read(GT_REG_PRODUCT_ID, id, sizeof(id)) == ESP_OK;
    const bool have_version = gt_read(GT_REG_CONFIG_VER, &version, 1) == ESP_OK;
    const bool have_range = gt_read(GT_REG_X_OUT_MAX, range, sizeof(range)) == ESP_OK;

    if (have_id) {
        for (int i = 0; i < 4; i++) {
            ascii[i] = (id[i] >= 0x20 && id[i] <= 0x7E) ? (char)id[i] : '?';
        }
    }
    const unsigned x_max = have_range ? (unsigned)(range[0] | ((unsigned)range[1] << 8)) : 0;
    const unsigned y_max = have_range ? (unsigned)(range[2] | ((unsigned)range[3] << 8)) : 0;

    /* Keep what the controller says about its space: touch_map() needs it, and a
     * range that does not describe the panel is the difference between a tap
     * that lands on its widget and one that lands next to it. */
    s_ctrl_x_max = (uint16_t)x_max;
    s_ctrl_y_max = (uint16_t)y_max;
    s_swap_xy = range_is_transposed();
#if CONFIG_ECHO_DISPLAY_TOUCH_SWAP_XY
    s_swap_xy = true; /* forced: for a module whose announced range lies */
#endif

    ESP_LOGI(TAG,
             "controller 0x%02X: id=\"%s\" (%02X %02X %02X %02X), config version %u, "
             "range x<=%u y<=%u, panel %dx%d",
             s_addr, ascii, id[0], id[1], id[2], id[3],
             have_version ? (unsigned)version : 0, x_max, y_max,
             (int)ECHO_DISPLAY_MAIN_H_RES, (int)ECHO_DISPLAY_MAIN_V_RES);

    if (!have_id) {
        ESP_LOGW(TAG, "product id read failed: something else may answer at 0x%02X", s_addr);
    }
    if (have_version && version == 0) {
        ESP_LOGW(TAG, "config version 0: the controller has no loaded configuration");
    }
    if (have_range && (x_max == 0 || y_max == 0)) {
        ESP_LOGW(TAG, "controller announces a zero coordinate range (x<=%u y<=%u)", x_max, y_max);
    }

    /* One line that says how a raw point becomes a pixel: without it a mapping
     * problem is indistinguishable from a widget that does not react. */
    decide_map_source();

    ESP_LOGI(TAG, "touch map: %s%s; %s; controller x<=%u y<=%u; display %dx%d",
             s_swap_xy ? "swap the axes" : "keep the axes", TOUCH_MIRROR_TEXT,
             map_source_text(),
             x_max, y_max, (int)ECHO_DISPLAY_MAIN_H_RES, (int)ECHO_DISPLAY_MAIN_V_RES);
    if (s_map_source == TOUCH_MAP_CAL) {
        ESP_LOGI(TAG,
                 "touch calibration: raw x %d..%d y %d..%d equals the display's corners",
                 (int)CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MIN,
                 (int)CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MAX,
                 (int)CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MIN,
                 (int)CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MAX);
    }
}

static void post_gesture(echo_gesture_kind_t kind, int x, int y)
{
    const echo_gesture_t evt = {
        .screen = ECHO_SCREEN_MAIN,
        .kind = kind,
        .x = x,
        .y = y,
    };
    esp_err_t err = echo_event_bus_post(ECHO_EVT_GESTURE, &evt, sizeof(evt));
    if (err != ESP_OK) {
        ESP_LOGD(TAG, "gesture post failed: %s", esp_err_to_name(err));
    }
}

/* Classify a completed touch and publish the matching gesture event. */
static void finish_touch(void)
{
    const TickType_t elapsed = xTaskGetTickCount() - s_track.start_ticks;
    const int x = s_track.last_x;
    const int y = s_track.last_y;
    const int dx = x - s_track.start_x;
    const int dy = y - s_track.start_y;
    const int adx = dx < 0 ? -dx : dx;
    const int ady = dy < 0 ? -dy : dy;

    if (adx >= TOUCH_SWIPE_MIN_PX && adx > ady) {
        post_gesture(dx > 0 ? ECHO_GESTURE_SWIPE_RIGHT : ECHO_GESTURE_SWIPE_LEFT, x, y);
    } else if (ady >= TOUCH_SWIPE_MIN_PX) {
        post_gesture(dy > 0 ? ECHO_GESTURE_SWIPE_DOWN : ECHO_GESTURE_SWIPE_UP, x, y);
    } else if (elapsed <= pdMS_TO_TICKS(TOUCH_TAP_MAX_MS)) {
        post_gesture(ECHO_GESTURE_TAP, x, y);
    }
}

/*
 * One poll.
 *   > 0 : a new frame reports a contact; *x/*y hold the first point
 *   = 0 : a new frame reports no contact (finger released)
 *   < 0 : no new frame since the last poll (finger state unchanged)
 *
 * The three-way result matters: a stationary finger produces no new frames, and
 * treating that as a release would fire a tap on every holding pause.
 */
static int gt_poll(int *x, int *y)
{
    uint8_t status = 0;
    if (gt_read(GT_REG_STATUS, &status, 1) != ESP_OK) {
        return -1;
    }
    s_last_status = status;
    if ((status & 0x80) == 0) {
        return -1; /* no new frame */
    }

    const uint8_t points = status & 0x0F;
    int touched = 0;
    if (points > 0) {
        uint8_t pt[GT_POINT_BYTES] = {0};
        if (gt_read(GT_REG_POINT1, pt, sizeof(pt)) == ESP_OK) {
            memcpy(s_last_point, pt, sizeof(pt));
            /*
             * Point layout: x_lo, x_hi, y_lo, y_hi, size_lo, size_hi, reserved,
             * reserved. No track-id byte in front, and both pairs are little
             * endian. Tapping the four corners of this panel made that plain:
             *   top-left      11 00 10 00 0B  -> (0x0011, 0x0010) = ( 17,   16)
             *   top-right     08 03 14 00 0F  -> (0x0308, 0x0014) = (776,   20)
             *   bottom-left   0C 00 F3 04 14  -> (0x000C, 0x04F3) = ( 12, 1267)
             *   bottom-right  FF 02 EC 04 20  -> (0x02FF, 0x04EC) = (767, 1260)
             * a clean rectangle about one percent inside the panel, with contact
             * sizes 11..32, which is a finger. Reading the pairs the way the
             * datasheet describes instead (a track id at pt[0], high byte first)
             * splices y's low byte onto x's high byte: the same bottom-right tap
             * comes out (748, 1056), and a tap on the bottom edge 1039 instead of
             * ~1260 -- 220 pixels up, on the page's data-grow spacer, where
             * nothing reacts. Every raw coordinate logged before this fix, and
             * the whole 245/789/14/1045 calibration derived from it, came from
             * that shift.
             */
            *x = (int)(((uint16_t)pt[1] << 8) | pt[0]);
            *y = (int)(((uint16_t)pt[3] << 8) | pt[2]);
            touched = 1;
        }
    }

    /* Bit 7 must be cleared so the controller reports the next frame. */
    gt_write_u8(GT_REG_STATUS, 0x00);
    return touched;
}

/* Status byte + point 1 window, read once per contact for the diagnostic log. */
static void gt_read_window(void)
{
    s_last_window_valid =
        gt_read(GT_REG_WINDOW, s_last_window, sizeof(s_last_window)) == ESP_OK;
}

/*
 * One line per contact, with the bytes exactly as the controller sent them.
 * A constant point (every touch reported at the same place) is visible here as
 * an 0xFF fill or as an out-of-range raw value, which is what tells a missing
 * controller configuration apart from a coordinate-space mismatch.
 */
static void gt_log_contact(int raw_x, int raw_y, int x, int y)
{
    if (s_last_window_valid) {
        ESP_LOGI(TAG,
                 "contact status=0x%02X pts=%u raw=(%d,%d) mapped=(%d,%d) "
                 "point=%02X %02X %02X %02X %02X %02X %02X %02X "
                 "window=%02X %02X %02X %02X %02X %02X %02X %02X %02X %02X",
                 s_last_status, (unsigned)(s_last_status & 0x0F), raw_x, raw_y, x, y,
                 s_last_point[0], s_last_point[1], s_last_point[2], s_last_point[3],
                 s_last_point[4], s_last_point[5], s_last_point[6], s_last_point[7],
                 s_last_window[0], s_last_window[1], s_last_window[2], s_last_window[3],
                 s_last_window[4], s_last_window[5], s_last_window[6], s_last_window[7],
                 s_last_window[8], s_last_window[9]);
    } else {
        ESP_LOGI(TAG, "contact status=0x%02X pts=%u raw=(%d,%d) mapped=(%d,%d) "
                      "point=%02X %02X %02X %02X %02X %02X %02X %02X",
                 s_last_status, (unsigned)(s_last_status & 0x0F), raw_x, raw_y, x, y,
                 s_last_point[0], s_last_point[1], s_last_point[2], s_last_point[3],
                 s_last_point[4], s_last_point[5], s_last_point[6], s_last_point[7]);
    }

    /*
     * No range check here: the raw values are *not* in the panel's space (see the
     * map above), so whether a value can be meant for this panel is decided in
     * map_axis(). The value of this log is the bytes themselves.
     */
}

/*
 * Publish one edge. A repeat of the same state (a moving finger, or a frame
 * that reports the same contact again) only updates the coordinates in place,
 * so a stationary hold can never fill the queue. When the queue is full the
 * *oldest* edge is dropped: losing a stale transition costs at most one tap,
 * while dropping the newest would leave LVGL stuck in a pressed state.
 */
static void push_edge(bool pressed, int x, int y)
{
    taskENTER_CRITICAL(&s_point_mux);
    echo_touch_point_t *last =
        &s_edge[(uint8_t)((s_edge_tail + TOUCH_EDGE_QUEUE - 1) % TOUCH_EDGE_QUEUE)];
    if (s_edge_count > 0 && last->pressed == pressed) {
        last->x = x;
        last->y = y;
    } else {
        if (s_edge_count == TOUCH_EDGE_QUEUE) {
            s_edge_head = (uint8_t)((s_edge_head + 1) % TOUCH_EDGE_QUEUE);
            s_edge_count--;
        }
        s_edge[s_edge_tail].pressed = pressed;
        s_edge[s_edge_tail].x = x;
        s_edge[s_edge_tail].y = y;
        s_edge_tail = (uint8_t)((s_edge_tail + 1) % TOUCH_EDGE_QUEUE);
        s_edge_count++;
    }
    taskEXIT_CRITICAL(&s_point_mux);
}

/* ----------------------------------------------------------- coordinate map */

/* The mapping state (the controller's range, the axis order and the calibration
 * values) is declared above, next to gt_log_identity(), which reads the
 * controller at boot and decides it. */

/*
 * One axis: raw controller units -> display pixels. `cal_min`/`cal_max` are the
 * measured raw values of the display's first and last pixel on that axis (0/0
 * when uncalibrated); `announced` is the controller's own range (0 when it did
 * not say). Returns false for a value that cannot be meant for this panel.
 */
static bool map_axis(int raw, int cal_min, int cal_max, int announced, int pixels,
                     int *out)
{
    /* Which of the two scales applies was decided at boot (decide_map_source):
     * a stale calibration must not clamp a tap onto a corner. */
    int lo = (s_map_source == TOUCH_MAP_CAL) ? cal_min : 0;
    int hi = (s_map_source == TOUCH_MAP_CAL) ? cal_max : -1;
    if (hi <= lo) {
        if (s_map_source != TOUCH_MAP_ANNOUNCED || announced <= 0 || raw > announced - 1) {
            /* No scale at all, or a raw value the controller says it cannot
             * produce, which means the announced range does not describe this
             * module either. The raw value is then the safest pixel: it sits
             * within a few counts of the finger, while a scale built from the
             * wrong range puts the tap hundreds of pixels away. */
            if (!s_announced_short_warned && announced > 0 && raw > announced - 1) {
                s_announced_short_warned = true;
                ESP_LOGW(TAG,
                         "raw %d is past the announced range (last value %d): using raw counts "
                         "as pixels; the controller's configuration does not match this panel",
                         raw, announced - 1);
            }
            *out = raw;
            return raw >= 0 && raw < pixels;
        }
        hi = announced - 1;
    }

    const int span = hi - lo;
    const int slack = span / 3; /* a finger that reaches past the edge still counts */
    if (raw < lo - slack || raw > hi + slack) {
        return false;
    }

    int64_t value = ((int64_t)(raw - lo) * (pixels - 1) + span / 2) / span;
    if ((value < 0 || value > pixels - 1) && !s_clamp_warned) {
        s_clamp_warned = true;
        ESP_LOGW(TAG,
                 "raw %d is outside the mapped span %d..%d and was clamped: a tap that lands "
                 "on a corner instead of the finger means the scale does not fit this panel",
                 raw, lo, hi);
    }
    if (value < 0) {
        value = 0;
    } else if (value > pixels - 1) {
        value = pixels - 1;
    }
    *out = (int)value;
    return true;
}

/* Raw point -> panel pixels. False: the contact is not for this panel. */
static bool touch_map(int raw_x, int raw_y, int *out_x, int *out_y)
{
    int x = raw_x;
    int y = raw_y;
    if (s_swap_xy) {
        const int tmp = x;
        x = y;
        y = tmp;
    }

    /* After the swap each value belongs to one display axis, whose natural range
     * is the controller's range for that axis — which may be the other one. */
    const int announced_x = s_swap_xy ? s_ctrl_y_max : s_ctrl_x_max;
    const int announced_y = s_swap_xy ? s_ctrl_x_max : s_ctrl_y_max;

    int px = 0;
    int py = 0;
    if (!map_axis(x, CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MIN, CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MAX,
                  announced_x, (int)ECHO_DISPLAY_MAIN_H_RES, &px) ||
        !map_axis(y, CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MIN, CONFIG_ECHO_DISPLAY_TOUCH_CAL_Y_MAX,
                  announced_y, (int)ECHO_DISPLAY_MAIN_V_RES, &py)) {
        return false;
    }

#if CONFIG_ECHO_DISPLAY_TOUCH_MIRROR_X
    px = (int)ECHO_DISPLAY_MAIN_H_RES - 1 - px;
#endif
#if CONFIG_ECHO_DISPLAY_TOUCH_MIRROR_Y
    py = (int)ECHO_DISPLAY_MAIN_V_RES - 1 - py;
#endif

    *out_x = px;
    *out_y = py;
    return true;
}

static void touch_task(void *arg)
{
    (void)arg;
    ESP_LOGI(TAG, "touch polling started (%d ms)", TOUCH_POLL_MS);

    while (true) {
        int x = 0, y = 0;
        const int poll = gt_poll(&x, &y);

        int mx = 0;
        int my = 0;
        const bool contact = poll > 0 && touch_map(x, y, &mx, &my);

        if (poll > 0 && !contact) {
            /* A coordinate the controller cannot have meant. Dropping it is the
             * only safe reading: clamped onto the nearest corner it becomes a
             * press on a widget nobody touched. End the gesture with it, so no
             * tap or swipe is classified from a point that does not exist. */
            if (!s_space_warned) {
                s_space_warned = true;
                ESP_LOGW(TAG,
                         "raw (%d,%d) is outside the calibrated space: contacts like this "
                         "are dropped, not clamped",
                         x, y);
            }
            if (s_track.active) {
                s_track.active = false;
                push_edge(false, s_track.last_x, s_track.last_y);
            }
        } else if (contact) {
            if (!s_track.active) {
                s_track.active = true;
                s_track.start_x = mx;
                s_track.start_y = my;
                s_track.start_ticks = xTaskGetTickCount();
                /* Once per contact: what the controller actually sent. */
                gt_read_window();
                gt_log_contact(x, y, mx, my);
            }
            s_track.last_x = mx;
            s_track.last_y = my;
            push_edge(true, mx, my);
        } else if (poll == 0 && s_track.active) {
            /* Finger lifted: classify against the last coordinates seen. */
            s_track.active = false;
            finish_touch();
            push_edge(false, s_track.last_x, s_track.last_y);
        }
        vTaskDelay(pdMS_TO_TICKS(TOUCH_POLL_MS));
    }
}

esp_err_t echo_display_touch_init(void)
{
    if (s_ready) {
        return ESP_OK;
    }

    /* The waveshare driver installs the I2C port; a missing driver means the DSI
     * panel never came up, so there is nothing to attach to. */
    esp_err_t err = gt_probe();
    if (err != ESP_OK) {
        return err;
    }

    /* One line that says what the controller is and what space it reports in. */
    gt_log_identity();

    /* Clear any stale frame left by a warm reset. */
    gt_write_u8(GT_REG_STATUS, 0x00);

    /* Start from a clean, known-released state: no stale edges, and LVGL must
     * never believe a finger is down because of a previous boot. */
    s_edge_head = 0;
    s_edge_tail = 0;
    s_edge_count = 0;
    s_state.pressed = false;
    s_state.x = 0;
    s_state.y = 0;

    if (xTaskCreate(touch_task, "echo_touch", TOUCH_TASK_STACK, NULL,
                    TOUCH_TASK_PRIO, &s_task) != pdPASS) {
        ESP_LOGE(TAG, "touch task creation failed");
        return ESP_ERR_NO_MEM;
    }

    s_ready = true;
    return ESP_OK;
}

bool echo_display_touch_ready(void)
{
    return s_ready;
}

bool echo_display_touch_read(echo_touch_point_t *point)
{
    if (!s_ready || point == NULL) {
        return false;
    }
    taskENTER_CRITICAL(&s_point_mux);
    if (s_edge_count > 0) {
        /* Hand out exactly one transition per call, so a press and its release
         * queued while the UI task was repainting are delivered on consecutive
         * reads instead of collapsing into "already released". */
        s_state = s_edge[s_edge_head];
        s_edge_head = (uint8_t)((s_edge_head + 1) % TOUCH_EDGE_QUEUE);
        s_edge_count--;
    }
    *point = s_state;
    taskEXIT_CRITICAL(&s_point_mux);
    return true;
}

#else /* !CONFIG_ECHO_DISPLAY_TOUCH_ENABLED */

esp_err_t echo_display_touch_init(void)
{
    return ESP_OK;
}

bool echo_display_touch_ready(void)
{
    return false;
}

bool echo_display_touch_read(echo_touch_point_t *point)
{
    (void)point;
    return false;
}

#endif /* CONFIG_ECHO_DISPLAY_TOUCH_ENABLED */
