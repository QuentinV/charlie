/*
 * PAJ7620U2 air-gesture sensor on the display's I2C bus.
 *
 * The Waveshare JD9365 driver installs the legacy I2C driver on I2C_NUM_1
 * (SDA=GPIO7, SCL=GPIO8, 100 kHz) and never releases it, and the touch
 * controller already talks to that port. This driver therefore only issues
 * transfers on the existing port — a second i2c_driver_install() on the same
 * port would fail. echo_sensors_init() must run after echo_display_init().
 *
 * The sensor answers on 0x73. Gesture flags live in bank 0, registers 0x43
 * (up/down/left/right/forward/backward/clockwise/counter-clockwise) and 0x44
 * (wave); each flag is cleared by writing the register back with zeros.
 *
 * Initialisation writes the complete vendor sequence (see k_init_regs). An
 * earlier revision wrote only the 0x37..0x6E slice of bank 0, which was not a
 * subset of the real table: it lacked the 0x32..0x36 preamble, carried different
 * values for 0x64..0x6A (the detection tuning registers), and omitted both the
 * 0x80..0xAB threshold/timing block and the whole bank-1 block. A sensor
 * configured that way answers on I2C, reports the right part id and then never
 * sets a gesture flag — a very confusing failure mode, and the reason the reduced
 * table is not worth reintroducing.
 *
 * The vendor table ends inside bank 1, where 0x43/0x44 are proximity registers
 * rather than the gesture flags, so the bank is switched back to 0 and verified
 * before the polling task starts.
 *
 * The INT output (active low) drives the reads: a falling edge on it wakes the
 * task, which then reads the gesture registers, so an idle sensor costs neither
 * wakeups nor I2C traffic. Without a pin - or if the interrupt cannot be set up -
 * the driver falls back to a 30 ms poll loop gated by the same line and says so in
 * the log: a gate that never opens would otherwise hide every other problem behind
 * a task that never wakes.
 *
 * Bring-up diagnostics: the first transfer either answers or it does not, and a
 * bare "no ACK" is hard to act on, so a failure also dumps every I2C address that
 * answers on the shared bus. The onboard devices (0x18 codec, 0x45 panel
 * backlight, 0x5D touch) are the control group that separates "the sensor is
 * missing" from "the bus itself is broken".
 */
#include "echo_sensors_internal.h"

#include "driver/gpio.h"
#include "driver/i2c.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sdkconfig.h"

#ifdef CONFIG_ECHO_SENSORS_PAJ7620_ENABLED

#include <stdio.h>

#include "echo_events.h"

static const char *TAG = "echo_gesture";

#define PAJ_ADDR        ((uint16_t)CONFIG_ECHO_SENSORS_PAJ7620_I2C_ADDR)
#define PAJ_PORT        ((i2c_port_t)CONFIG_ECHO_SENSORS_I2C_PORT)
#define PAJ_TIMEOUT     pdMS_TO_TICKS(50)
#define PAJ_POLL_MS     CONFIG_ECHO_SENSORS_PAJ7620_POLL_MS
#define PAJ_TASK_STACK  3072
#define PAJ_TASK_PRIO   3

/* Bank-0 registers. */
#define PAJ_REG_BANK_SEL    0xEF
#define PAJ_REG_PART_ID0    0x00
#define PAJ_REG_PART_ID1    0x01
#define PAJ_REG_FLAGS_A     0x43
#define PAJ_REG_FLAGS_B     0x44

#define PAJ_PART_ID0_VAL    0x20
#define PAJ_PART_ID1_VAL    0x76

/* Flags in 0x43. */
#define PAJ_F_UP            0x01
#define PAJ_F_DOWN          0x02
#define PAJ_F_LEFT          0x04
#define PAJ_F_RIGHT         0x08
#define PAJ_F_FORWARD       0x10
#define PAJ_F_BACKWARD      0x20
#define PAJ_F_CLOCKWISE     0x40
#define PAJ_F_COUNTERCW     0x80
/* Flag in 0x44. */
#define PAJ_F_WAVE          0x01

/*
 * Complete PAJ7620U2 initialisation sequence: the PixArt vendor table as
 * published in DFRobot_PAJ7620U2 (initRegisterArray[219][2], MIT licence,
 * https://github.com/DFRobot/DFRobot_PAJ7620U2). Verbatim, in order, because the
 * detection tuning is a coupled set of values — partially copying it is what
 * broke gesture detection before.
 *
 * Entry 0 selects bank 0. Entry 113 {0xEF,0x01} selects bank 1 and the table ends
 * there, so the caller must switch back to bank 0 (and verify) before reading the
 * gesture flags.
 */
static const uint8_t k_init_regs[][2] = {
    /* Bank 0: part config, gesture masks (0x41/0x42), detection thresholds. */
    {0xEF, 0x00},
    {0x32, 0x29}, {0x33, 0x01}, {0x34, 0x00}, {0x35, 0x01},
    {0x36, 0x00}, {0x37, 0x07}, {0x38, 0x17}, {0x39, 0x06},
    {0x3A, 0x12}, {0x3F, 0x00}, {0x40, 0x02}, {0x41, 0xFF},
    {0x42, 0x01}, {0x46, 0x2D}, {0x47, 0x0F}, {0x48, 0x3C},
    {0x49, 0x00}, {0x4A, 0x1E}, {0x4B, 0x00}, {0x4C, 0x20},
    {0x4D, 0x00}, {0x4E, 0x1A}, {0x4F, 0x14}, {0x50, 0x00},
    {0x51, 0x10}, {0x52, 0x00}, {0x5C, 0x02}, {0x5D, 0x00},
    {0x5E, 0x10}, {0x5F, 0x3F}, {0x60, 0x27}, {0x61, 0x28},
    {0x62, 0x00}, {0x63, 0x03}, {0x64, 0xF7}, {0x65, 0x03},
    {0x66, 0xD9}, {0x67, 0x03}, {0x68, 0x01}, {0x69, 0xC8},
    {0x6A, 0x40}, {0x6D, 0x04}, {0x6E, 0x00}, {0x6F, 0x00},
    {0x70, 0x80}, {0x71, 0x00}, {0x72, 0x00}, {0x73, 0x00},
    {0x74, 0xF0}, {0x75, 0x00}, {0x80, 0x42}, {0x81, 0x44},
    {0x82, 0x04}, {0x83, 0x20}, {0x84, 0x20}, {0x85, 0x00},
    {0x86, 0x10}, {0x87, 0x00}, {0x88, 0x05}, {0x89, 0x18},
    {0x8A, 0x10}, {0x8B, 0x01}, {0x8C, 0x37}, {0x8D, 0x00},
    {0x8E, 0xF0}, {0x8F, 0x81}, {0x90, 0x06}, {0x91, 0x06},
    {0x92, 0x1E}, {0x93, 0x0D}, {0x94, 0x0A}, {0x95, 0x0A},
    {0x96, 0x0C}, {0x97, 0x05}, {0x98, 0x0A}, {0x99, 0x41},
    {0x9A, 0x14}, {0x9B, 0x0A}, {0x9C, 0x3F}, {0x9D, 0x33},
    {0x9E, 0xAE}, {0x9F, 0xF9}, {0xA0, 0x48}, {0xA1, 0x13},
    {0xA2, 0x10}, {0xA3, 0x08}, {0xA4, 0x30}, {0xA5, 0x19},
    {0xA6, 0x10}, {0xA7, 0x08}, {0xA8, 0x24}, {0xA9, 0x04},
    {0xAA, 0x1E}, {0xAB, 0x1E}, {0xCC, 0x19}, {0xCD, 0x0B},
    {0xCE, 0x13}, {0xCF, 0x64}, {0xD0, 0x21}, {0xD1, 0x0F},
    {0xD2, 0x88}, {0xE0, 0x01}, {0xE1, 0x04}, {0xE2, 0x41},
    {0xE3, 0xD6}, {0xE4, 0x00}, {0xE5, 0x0C}, {0xE6, 0x0A},
    {0xE7, 0x00}, {0xE8, 0x00}, {0xE9, 0x00}, {0xEE, 0x07},
    /* Bank 1: proximity gain, idle/operation step timing, operation enable. */
    {0xEF, 0x01},
    {0x00, 0x1E}, {0x01, 0x1E}, {0x02, 0x0F}, {0x03, 0x10},
    {0x04, 0x02}, {0x05, 0x00}, {0x06, 0xB0}, {0x07, 0x04},
    {0x08, 0x0D}, {0x09, 0x0E}, {0x0A, 0x9C}, {0x0B, 0x04},
    {0x0C, 0x05}, {0x0D, 0x0F}, {0x0E, 0x02}, {0x0F, 0x12},
    {0x10, 0x02}, {0x11, 0x02}, {0x12, 0x00}, {0x13, 0x01},
    {0x14, 0x05}, {0x15, 0x07}, {0x16, 0x05}, {0x17, 0x07},
    {0x18, 0x01}, {0x19, 0x04}, {0x1A, 0x05}, {0x1B, 0x0C},
    {0x1C, 0x2A}, {0x1D, 0x01}, {0x1E, 0x00}, {0x21, 0x00},
    {0x22, 0x00}, {0x23, 0x00}, {0x25, 0x01}, {0x26, 0x00},
    {0x27, 0x39}, {0x28, 0x7F}, {0x29, 0x08}, {0x30, 0x03},
    {0x31, 0x00}, {0x32, 0x1A}, {0x33, 0x1A}, {0x34, 0x07},
    {0x35, 0x07}, {0x36, 0x01}, {0x37, 0xFF}, {0x38, 0x36},
    {0x39, 0x07}, {0x3A, 0x00}, {0x3E, 0xFF}, {0x3F, 0x00},
    {0x40, 0x77}, {0x41, 0x40}, {0x42, 0x00}, {0x43, 0x30},
    {0x44, 0xA0}, {0x45, 0x5C}, {0x46, 0x00}, {0x47, 0x00},
    {0x48, 0x58}, {0x4A, 0x1E}, {0x4B, 0x1E}, {0x4C, 0x00},
    {0x4D, 0x00}, {0x4E, 0xA0}, {0x4F, 0x80}, {0x50, 0x00},
    {0x51, 0x00}, {0x52, 0x00}, {0x53, 0x00}, {0x54, 0x00},
    {0x57, 0x80}, {0x59, 0x10}, {0x5A, 0x08}, {0x5B, 0x94},
    {0x5C, 0xE8}, {0x5D, 0x08}, {0x5E, 0x3D}, {0x5F, 0x99},
    {0x60, 0x45}, {0x61, 0x40}, {0x63, 0x2D}, {0x64, 0x02},
    {0x65, 0x96}, {0x66, 0x00}, {0x67, 0x97}, {0x68, 0x01},
    {0x69, 0xCD}, {0x6A, 0x01}, {0x6B, 0xB0}, {0x6C, 0x04},
    {0x6D, 0x2C}, {0x6E, 0x01}, {0x6F, 0x32}, {0x71, 0x00},
    {0x72, 0x01}, {0x73, 0x35}, {0x74, 0x00}, {0x75, 0x33},
    {0x76, 0x31}, {0x77, 0x01}, {0x7C, 0x84}, {0x7D, 0x03},
    {0x7E, 0x01},
};

static TaskHandle_t s_task;
static volatile bool s_ready;

/* INT GPIO actually in use; -1 (the Kconfig default) means "poll unconditionally". */
static int s_int_gpio = CONFIG_ECHO_SENSORS_PAJ7620_INT_GPIO;

/* Interrupt-driven mode (the normal one here): the task sleeps until the ISR
 * notifies it, so an idle sensor costs neither wakeups nor I2C traffic. */
static bool s_int_driven;
static volatile uint32_t s_int_edges; /* incremented by the ISR only */

/* Slow self-healing read; 0 = strictly interrupt-driven (Kconfig, see help). */
#define PAJ_SAFETY_READ_MS CONFIG_ECHO_SENSORS_PAJ7620_SAFETY_READ_MS

static esp_err_t paj_write_u8(uint8_t reg, uint8_t value)
{
    const uint8_t payload[2] = {reg, value};
    return i2c_master_write_to_device(PAJ_PORT, PAJ_ADDR, payload, sizeof(payload),
                                      PAJ_TIMEOUT);
}

static esp_err_t paj_read(uint8_t reg, uint8_t *buf, size_t len)
{
    return i2c_master_write_read_device(PAJ_PORT, PAJ_ADDR, &reg, 1, buf, len,
                                        PAJ_TIMEOUT);
}

/* Human-readable hint for the codes the legacy I2C master returns. */
static const char *paj_i2c_hint(esp_err_t err)
{
    switch (err) {
    case ESP_FAIL:
        return "NACK - nobody acknowledged the address (power, swapped SDA/SCL, or a "
               "different chip/address)";
    case ESP_ERR_INVALID_STATE:
        return "the shared I2C port is not installed - the display driver must come "
               "up first, this driver only reuses its bus";
    case ESP_ERR_TIMEOUT:
        return "bus busy or a line held low";
    default:
        return "unexpected I2C failure";
    }
}

/* First transfer of the sequence: either it answers or the sensor is not there. A
 * supply that is still settling can leave the chip mute for a moment, so retry
 * before declaring it absent. */
static esp_err_t paj_select_bank(uint8_t bank)
{
    esp_err_t err = ESP_FAIL;
    for (int attempt = 0; attempt < 3; attempt++) {
        err = paj_write_u8(PAJ_REG_BANK_SEL, bank);
        if (err == ESP_OK) {
            return ESP_OK;
        }
        vTaskDelay(pdMS_TO_TICKS(20));
    }
    return err;
}

/* One address probe. The legacy driver has no probe helper, so a one-byte read is
 * used: a present slave ACKs the address byte, which is exactly the distinction
 * needed here. */
static bool paj_probe(uint16_t addr, uint32_t timeout_ms)
{
    uint8_t dummy = 0;
    return i2c_master_read_from_device(PAJ_PORT, addr, &dummy, 1,
                                       pdMS_TO_TICKS(timeout_ms)) == ESP_OK;
}

/* Devices known to live on the display's shared bus (GPIO7/8 on the carrier). */
static const char *paj_bus_name(uint16_t addr)
{
    switch (addr) {
    case 0x18: return " (ES8311 codec)";
    case 0x45: return " (panel backlight)";
    case 0x5D: return " (touch)";
    case 0x14: return " (touch, alt address)";
    default:   return "";
    }
}

/*
 * Dump every address that answers on the display's bus. Only called on failure,
 * where "nothing at 0x73" is ambiguous on its own: the onboard devices are the
 * control group that tells a missing sensor apart from a broken bus.
 */
static void paj_scan_bus(void)
{
    char list[192] = {};
    size_t used = 0;
    int count = 0;
    bool sensor_found = false;
    uint8_t dummy = 0;

    /* A device we know is on this bus doubles as a proof that the port exists. */
    const esp_err_t port_err =
        i2c_master_read_from_device(PAJ_PORT, 0x45, &dummy, 1, pdMS_TO_TICKS(20));
    if (port_err == ESP_ERR_INVALID_STATE) {
        ESP_LOGE(TAG, "I2C scan skipped: port %d is not installed (%s)", (int)PAJ_PORT,
                 paj_i2c_hint(port_err));
        return;
    }

    for (uint16_t addr = 0x08; addr <= 0x77 && (used + 32) < sizeof(list); addr++) {
        if (!paj_probe(addr, 20)) {
            continue;
        }
        const int n = snprintf(list + used, sizeof(list) - used, "%s0x%02X%s",
                               count > 0 ? " " : "", (unsigned)addr, paj_bus_name(addr));
        if (n > 0) {
            used += (size_t)n;
        }
        count++;
        if (addr == PAJ_ADDR) {
            sensor_found = true;
        }
    }

    ESP_LOGI(TAG, "I2C scan of port %d: %d device(s) -> %s", (int)PAJ_PORT, count,
             count > 0 ? list : "(none)");

    if (count == 0) {
        ESP_LOGW(TAG, "no device answers at all: the shared bus or its pull-ups are at "
                      "fault, not the gesture sensor");
    } else if (sensor_found) {
        ESP_LOGI(TAG, "0x%02X answers: the sensor is on the bus, so the failure is above "
                      "the I2C layer", (unsigned)PAJ_ADDR);
    } else {
        ESP_LOGW(TAG, "nothing at 0x%02X: the PAJ7620U2 is not answering. Check its "
                      "supply (3V3, or VIN if the module has a regulator), that SDA/SCL "
                      "are not swapped (board SDA=GPIO7, SCL=GPIO8) and that the module "
                      "really is a PAJ7620U2 (fixed address 0x73, part id 0x20 0x76)",
                 (unsigned)PAJ_ADDR);
    }
}

static void publish(echo_gesture_kind_t kind, uint8_t flags_a, uint8_t flags_b)
{
    const echo_air_gesture_t evt = {
        .kind = kind,
        .timestamp_us = esp_timer_get_time(),
        .raw_flags = {flags_a, flags_b},
    };
    const esp_err_t err = echo_event_bus_post(ECHO_EVT_AIR_GESTURE, &evt, sizeof(evt));
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "event post failed: %s", esp_err_to_name(err));
    }
}

/* Publish one event per asserted flag. The sensor almost always reports a
 * single flag per gesture, but the loop keeps the rare double match intact. */
static void handle_flags(uint8_t flags_a, uint8_t flags_b)
{
    static const struct {
        uint8_t             mask;
        echo_gesture_kind_t kind;
    } k_map_a[] = {
        {PAJ_F_UP,        ECHO_GESTURE_SWIPE_UP},
        {PAJ_F_DOWN,      ECHO_GESTURE_SWIPE_DOWN},
        {PAJ_F_LEFT,      ECHO_GESTURE_SWIPE_LEFT},
        {PAJ_F_RIGHT,     ECHO_GESTURE_SWIPE_RIGHT},
        {PAJ_F_FORWARD,   ECHO_GESTURE_FORWARD},
        {PAJ_F_BACKWARD,  ECHO_GESTURE_BACKWARD},
        {PAJ_F_CLOCKWISE, ECHO_GESTURE_CLOCKWISE},
        {PAJ_F_COUNTERCW, ECHO_GESTURE_COUNTERCLOCKWISE},
    };

    ESP_LOGI(TAG, "gesture flags 0x%02X/0x%02X", flags_a, flags_b);
    for (size_t i = 0; i < sizeof(k_map_a) / sizeof(k_map_a[0]); i++) {
        if ((flags_a & k_map_a[i].mask) != 0) {
            publish(k_map_a[i].kind, flags_a, flags_b);
        }
    }
    if ((flags_b & PAJ_F_WAVE) != 0) {
        publish(ECHO_GESTURE_WAVE, flags_a, flags_b);
    }
}

/* Read and clear the gesture registers. Returns true when a gesture was posted. */
static bool poll_once(void)
{
    uint8_t flags[2] = {0};
    const esp_err_t err = paj_read(PAJ_REG_FLAGS_A, flags, sizeof(flags));
    if (err != ESP_OK) {
        ESP_LOGD(TAG, "flag read failed: %s", esp_err_to_name(err));
        return false;
    }
    if ((flags[0] | flags[1]) == 0) {
        return false;
    }

    /* Clear before publishing: a failed post must not replay the gesture. */
    (void)paj_write_u8(PAJ_REG_FLAGS_A, 0x00);
    (void)paj_write_u8(PAJ_REG_FLAGS_B, 0x00);

    handle_flags(flags[0], flags[1]);
    return true;
}

/*
 * INT handler. The sensor pulls the line low when it has a gesture, so the ISR
 * only counts the edge and wakes the task; the register reads stay in poll_once()
 * on the task, because an I2C transaction has no business in an interrupt.
 *
 * Deliberately not IRAM-resident: xTaskNotifyGiveFromISR lives in flash in this
 * build (there is no CONFIG_FREERTOS_PLACE_FUNCTIONS_IN_IRAM in this IDF tree),
 * so ESP_INTR_FLAG_IRAM would fault during a flash write. The consequence is that
 * the interrupt is masked while flash is written (NVS commit, SPIFFS, OTA), and an
 * edge arriving in that window is lost - which is exactly what
 * PAJ_SAFETY_READ_MS exists to cover.
 */
static void paj_int_isr(void *arg)
{
    (void)arg;
    /* Plain assignment, not ++: C++20 deprecates incrementing a volatile (GCC
     * -Wvolatile), and a volatile read/write pair is all this counter needs. */
    s_int_edges = s_int_edges + 1;
    if (s_task != NULL) {
        BaseType_t higher_prio_woken = pdFALSE;
        vTaskNotifyGiveFromISR(s_task, &higher_prio_woken);
        if (higher_prio_woken == pdTRUE) {
            portYIELD_FROM_ISR();
        }
    }
}

/*
 * Interrupt-driven task: block until the ISR reports an edge, then read the
 * flags. No timer, no pin sampling, no periodic I2C while the sensor is idle.
 *
 * PAJ_SAFETY_READ_MS > 0 makes the task wake on that period as well, which heals
 * a lost edge (the flags latch, but a line that is already low cannot produce a
 * second falling edge) and re-enables the periodic counters; at 0 both are gone
 * and the driver stays quiet by design until the sensor speaks.
 */
static void paj7620_int_task(void *arg)
{
    (void)arg;
    ESP_LOGI(TAG, "INT%d drives the reads (safety read %d ms)", s_int_gpio,
             PAJ_SAFETY_READ_MS);

    /* Pick up anything latched before this task existed: the interrupt is armed
     * first, so an edge that arrived while s_task was still NULL was counted but
     * not notified - its flags are still sitting in the sensor. */
    (void)poll_once();

    while (true) {
        const TickType_t wait = (PAJ_SAFETY_READ_MS > 0)
                                    ? pdMS_TO_TICKS(PAJ_SAFETY_READ_MS)
                                    : portMAX_DELAY;
        const uint32_t edges = ulTaskNotifyTake(pdTRUE, wait);

        (void)poll_once();

#if CONFIG_ECHO_DEBUG_LOG_GESTURES
        /* Event-driven rather than periodic: one line per wake. `edges == 0` means
         * a safety timeout (or a spurious wake) did it, i.e. the interrupt is not
         * delivering - the hint that this pin's ISR never fires. */
        ESP_LOGD(TAG, "wake: %u edge(s), %u total, INT now %s", (unsigned)edges,
                 (unsigned)s_int_edges,
                 gpio_get_level((gpio_num_t)s_int_gpio) == 0 ? "low" : "high");
#endif

        /* A gesture that lands while the read above is in flight pulls the line
         * low again, and a line that is already low cannot make another falling
         * edge - drain it here instead of waiting for an interrupt that will not
         * come. One level check; nothing periodic. */
        if (gpio_get_level((gpio_num_t)s_int_gpio) == 0) {
            (void)poll_once();
        }
    }
}

/* Log the diagnostic counters about once a second. Rounded up, so a poll period
 * above 1000 ms cannot turn the modulo below into a division by zero. */
#define PAJ_DIAG_PERIOD_TICKS ((1000 + PAJ_POLL_MS - 1) / PAJ_POLL_MS)

/*
 * Fallback task: the 30 ms loop, with the INT line as a gate when a pin is
 * configured. Used only when the interrupt cannot be set up, so a board whose INT
 * is unwired (or not routable) still detects gestures.
 */
static void paj7620_poll_task(void *arg)
{
    (void)arg;
    ESP_LOGI(TAG, "polling every %d ms (INT %s)", PAJ_POLL_MS,
             s_int_gpio >= 0 ? "gated" : "ignored");

#if CONFIG_ECHO_DEBUG_LOG_GESTURES
    /* `blocked == polls` for seconds in a row means the gate never opens, i.e. INT
     * never asserts and every gesture is being skipped - the failure this counter
     * exists to expose. */
    uint32_t probes = 0;
    uint32_t polls = 0;
    uint32_t blocked = 0;
#endif

    while (true) {
#if CONFIG_ECHO_DEBUG_LOG_GESTURES
        polls++;
#endif

        const bool gated =
            (s_int_gpio >= 0 && gpio_get_level((gpio_num_t)s_int_gpio) != 0);
        if (gated) {
#if CONFIG_ECHO_DEBUG_LOG_GESTURES
            blocked++;
#endif
        } else {
            (void)poll_once();
        }

#if CONFIG_ECHO_DEBUG_LOG_GESTURES
        if ((++probes % PAJ_DIAG_PERIOD_TICKS) == 0) {
            if (s_int_gpio >= 0) {
                ESP_LOGD(TAG, "gate: INT%d idle for %u of %u polls (%u reads)",
                         s_int_gpio, (unsigned)blocked, (unsigned)polls,
                         (unsigned)(polls - blocked));
            }
            blocked = 0;
            polls = 0;
        }
#endif
        vTaskDelay(pdMS_TO_TICKS(PAJ_POLL_MS));
    }
}

esp_err_t echo_sensor_paj7620_start(void)
{
    const esp_err_t bank_err = paj_select_bank(0x00);
    if (bank_err != ESP_OK) {
        ESP_LOGE(TAG, "bank 0 select failed: %s (%s)", esp_err_to_name(bank_err),
                 paj_i2c_hint(bank_err));
        paj_scan_bus();
        return bank_err;
    }

    uint8_t id[2] = {0};
    const esp_err_t id_err = paj_read(PAJ_REG_PART_ID0, id, sizeof(id));
    if (id_err != ESP_OK) {
        ESP_LOGE(TAG, "part id read failed: %s (%s)", esp_err_to_name(id_err),
                 paj_i2c_hint(id_err));
        paj_scan_bus();
        return id_err;
    }
    if (id[0] != PAJ_PART_ID0_VAL || id[1] != PAJ_PART_ID1_VAL) {
        ESP_LOGE(TAG, "unexpected part id 0x%02X 0x%02X at 0x%02X (expected 0x%02X 0x%02X)",
                 id[0], id[1], (unsigned)PAJ_ADDR, (unsigned)PAJ_PART_ID0_VAL,
                 (unsigned)PAJ_PART_ID1_VAL);
        paj_scan_bus();
        return ESP_ERR_NOT_FOUND;
    }

    for (size_t i = 0; i < sizeof(k_init_regs) / sizeof(k_init_regs[0]); i++) {
        esp_err_t err = paj_write_u8(k_init_regs[i][0], k_init_regs[i][1]);
        if (err != ESP_OK) {
            /* 219 writes on a bus the touch task also polls every 20 ms: one retry
             * keeps a transient NACK from aborting the whole sequence, and the
             * retry is logged so a genuinely flaky bus is still visible. */
            vTaskDelay(pdMS_TO_TICKS(5));
            err = paj_write_u8(k_init_regs[i][0], k_init_regs[i][1]);
            if (err != ESP_OK) {
                ESP_LOGE(TAG, "init register 0x%02X = 0x%02X failed: %s (%s)",
                         k_init_regs[i][0], k_init_regs[i][1], esp_err_to_name(err),
                         paj_i2c_hint(err));
                paj_scan_bus();
                return err;
            }
            ESP_LOGW(TAG, "init register 0x%02X needed a second attempt",
                     k_init_regs[i][0]);
        }
    }

    /* The vendor table ends inside bank 1, where 0x43/0x44 are proximity gain and
     * step-timing registers rather than the gesture flags. Switch back and verify
     * with the part id: bank 0 reads 0x20 0x76, bank 1 reads 0x1E 0x1E. */
    const esp_err_t bank_err2 = paj_select_bank(0x00);
    if (bank_err2 != ESP_OK) {
        ESP_LOGE(TAG, "bank 0 re-select failed: %s (%s)", esp_err_to_name(bank_err2),
                 paj_i2c_hint(bank_err2));
        return bank_err2;
    }
    uint8_t verify[2] = {0};
    const esp_err_t verify_err = paj_read(PAJ_REG_PART_ID0, verify, sizeof(verify));
    if (verify_err != ESP_OK) {
        ESP_LOGE(TAG, "post-init part id read failed: %s (%s)", esp_err_to_name(verify_err),
                 paj_i2c_hint(verify_err));
        return verify_err;
    }
    if (verify[0] != PAJ_PART_ID0_VAL || verify[1] != PAJ_PART_ID1_VAL) {
        ESP_LOGE(TAG, "still not in bank 0 after the init table: part id 0x%02X 0x%02X "
                      "(bank 1 answers 0x1E 0x1E) - the flags would be read from bank-1 "
                      "proximity registers", verify[0], verify[1]);
        return ESP_ERR_INVALID_STATE;
    }

    /* A warm reset does not reset the sensor, so drop any flag that was latched
     * before this boot: otherwise the first poll publishes a gesture nobody made. */
    (void)paj_write_u8(PAJ_REG_FLAGS_A, 0x00);
    (void)paj_write_u8(PAJ_REG_FLAGS_B, 0x00);

    ESP_LOGI(TAG, "PAJ7620U2 at 0x%02X initialised (%u vendor registers, bank 0 verified)",
             (unsigned)PAJ_ADDR, (unsigned)(sizeof(k_init_regs) / sizeof(k_init_regs[0])));
    /* With a pin configured the reads are driven by its falling edge; a pin the
     * driver cannot configure drops back to the poll loop rather than taking the
     * sensor down. */
    if (s_int_gpio >= 0) {
        const gpio_config_t int_cfg = {
            .pin_bit_mask = 1ULL << s_int_gpio,
            .mode = GPIO_MODE_INPUT,
            .pull_up_en = GPIO_PULLUP_ENABLE, /* open-drain, active low */
            .pull_down_en = GPIO_PULLDOWN_DISABLE,
            .intr_type = GPIO_INTR_NEGEDGE,
        };
        const esp_err_t int_err = gpio_config(&int_cfg);
        if (int_err != ESP_OK) {
            ESP_LOGW(TAG, "INT GPIO%d unusable (%s); falling back to the poll loop",
                     s_int_gpio, esp_err_to_name(int_err));
            s_int_gpio = -1;
        } else {
            s_int_driven = true;
        }
    }

    /* Arm the interrupt before the task exists: the ISR tolerates a NULL s_task
     * (it still counts the edge), and the task's first read picks the flags up. */
    if (s_int_driven) {
        /* Nothing else in the project installs this service; ESP_ERR_INVALID_STATE
         * means something did, which is not a problem. */
        esp_err_t isr_err = gpio_install_isr_service(0);
        if (isr_err == ESP_OK || isr_err == ESP_ERR_INVALID_STATE) {
            isr_err = gpio_isr_handler_add((gpio_num_t)s_int_gpio, paj_int_isr, NULL);
        }
        if (isr_err != ESP_OK) {
            ESP_LOGW(TAG, "INT%d cannot be an interrupt source (%s); falling back to "
                          "polling every %d ms", s_int_gpio, esp_err_to_name(isr_err),
                     PAJ_POLL_MS);
            s_int_driven = false;
        }
    }

    if (xTaskCreate(s_int_driven ? paj7620_int_task : paj7620_poll_task, "echo_gesture",
                    PAJ_TASK_STACK, NULL, PAJ_TASK_PRIO, &s_task) != pdPASS) {
        return ESP_ERR_NO_MEM;
    }

    s_ready = true;
    return ESP_OK;
}

bool echo_sensor_paj7620_ready(void)
{
    return s_ready;
}

#else /* !CONFIG_ECHO_SENSORS_PAJ7620_ENABLED */

esp_err_t echo_sensor_paj7620_start(void)
{
    return ESP_OK;
}

bool echo_sensor_paj7620_ready(void)
{
    return false;
}

#endif /* CONFIG_ECHO_SENSORS_PAJ7620_ENABLED */
