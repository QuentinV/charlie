# Module on/off toggles (bring-up & testing)

How to enable/disable one subsystem at a time while bringing the board up.
Nothing here needs code changes: every module is already gated by a Kconfig
boolean, and the firmware degrades gracefully (logs an error, keeps booting) when
a module is off.

## Where the switch lives

The **live** configuration is the file `sdkconfig.esp32-p4-evboard` (committed to
git). `sdkconfig.defaults` only seeds a *fresh* config, so editing it does **not**
change an existing build. Change a module in one of two ways.

### Option A — menuconfig (recommended)

```powershell
pio run -t menuconfig
```

Open the matching menu and toggle the option:

| Menu | What it holds |
| --- | --- |
| `echo_display` | 10.1" DSI panel, 3.5" SPI panel, touch |
| `echo_sensors` | DHT22, PAJ7620U2 |
| `echo_wifi` | hosted Wi-Fi station |
| `echo_ha (Charlie server)` | Charlie WebSocket client |
| `echo_wakeword` | TFLite "Hey Charlie" engine |
| `echo_debug` | On-screen gesture readout (bring-up aid) |

Save and quit; the next `pio run` reconfigures automatically.

### Option B — edit `sdkconfig.esp32-p4-evboard` directly

PlatformIO re-runs CMake whenever this file is newer than
`.pio/build/esp32-p4-evboard/CMakeCache.txt`, so a save is picked up on the next
build. A boolean is written in exactly one of these two forms:

```
CONFIG_ECHO_DISPLAY_SPI_ENABLED=y            # enabled
# CONFIG_ECHO_DISPLAY_SPI_ENABLED is not set # disabled
```

> Do **not** write `CONFIG_ECHO_DISPLAY_SPI_ENABLED=n` — ESP-IDF only recognises
> the `# ... is not set` form for a disabled bool. Replace the whole line.

Then build:

```powershell
pio run -e esp32-p4-evboard
```

Only run `pio run -t clean` (or delete `.pio/build/esp32-p4-evboard`) if you also
changed a Kconfig `depends on` structure, not for a plain on/off toggle.

## The module map

| Kconfig symbol | Module | Default | When off |
| --- | --- | --- | --- |
| `CONFIG_ECHO_DISPLAY_DSI_ENABLED` | 10.1" DSI panel (JD9365) = `ECHO_DISPLAY_MAIN` | `y` | driver still compiles but is not initialised; `main` stays down, no boot screen on the 10.1" |
| `CONFIG_ECHO_DISPLAY_SPI_ENABLED` | 3.5" SPI panel (ST7796/ILI9488) = `ECHO_DISPLAY_AUX` | `y` | `echo_display_spi_*` stubs return `NOT_SUPPORTED`/`false`; `aux` down |
| `CONFIG_ECHO_DISPLAY_SPI_BL_GPIO` | 3.5" SPI panel backlight GPIO | `27` | `-1` = BL pin tied to 3V3: the panel still runs but the GPIO is never driven |
| `CONFIG_ECHO_DISPLAY_TOUCH_ENABLED` | Touch on the 10.1" (GT911/GT9271) | `y` | touch task not started; no `ECHO_EVT_GESTURE`, no LVGL pointer indev |
| `CONFIG_ECHO_DISPLAY_TOUCH_CAL_X_MIN` … `_Y_MAX` | Touch calibration: the raw readings for the display's top-left and bottom-right corners | `245`/`14` and `789`/`1045` (measured on this module) | all four at `0` = fall back to the range the controller announces at boot, and with no range either, 1:1 (raw units as pixels) |
| `CONFIG_ECHO_POWER_ENABLED` | Panel idle-sleep policy (`echo_power`) | `y` | both backlights are left as `echo_display` set them (both lit) |
| `CONFIG_ECHO_POWER_MAIN_IDLE_MS` | 10.1" panel idle sleep before its backlight goes off | `1800000` (30 min) | `0` = the 10.1" panel never sleeps |
| `CONFIG_ECHO_POWER_AUX_ENABLED` | Drive the 3.5" panel backlight from this policy | `y` | the 3.5" backlight is left as `echo_display` set it |
| `CONFIG_ECHO_POWER_AUX_IDLE_MS` | 3.5" panel idle sleep once a template lit it | `0` (stay lit while a page is showing: it is the kitchen clock) | `1800000` (30 min idle before its backlight goes off) |
| `CONFIG_ECHO_WIFI_ENABLED` | Hosted Wi-Fi station (P4 → C6 over SDIO) | `y` | `echo_wifi_connect()` not called; skips the hosted `esp_wifi_init()` RPC wait |
| `CONFIG_ECHO_WIFI_CONFIG_AP_ENABLED` | Setup SoftAP ("configuration mode") when unprovisioned/unreachable | `y` | `echo_wifi` never falls back to a SoftAP; an empty SSID just logs and stays offline |
| `CONFIG_ECHO_WIFI_CONFIG_AP_SSID` | Setup SoftAP name | `"EchoCook-Setup"` | — |
| `CONFIG_ECHO_WIFI_CONFIG_AP_AFTER_RETRIES` | Failed associations before the setup AP replaces the station | `10` | `0` = never fall back: keep retrying the stored network forever |
| `CONFIG_ECHO_WIFI_AP_IP` | Setup AP IPv4 address (portal URL) | `"192.168.4.1"` | — |
| `CONFIG_ECHO_PROVISION_ENABLED` | Setup portal (`echo_provision`) on the configuration AP | `y` | `echo_provision_init()` no-ops; the setup AP has no HTTP form |
| `CONFIG_ECHO_HA_ENABLED` | Charlie server WebSocket client | `y` | `echo_ha_start()` not called |
| `CONFIG_ECHO_OTA_ENABLED` | OTA updates (`echo_ota`, needs the two-OTA table) | `y` | `echo_ota_init()` not called; the server's `OTA` command is ignored (no download/flash) |
| `CONFIG_ECHO_SENSORS_DHT22_ENABLED` | DHT22 temperature/humidity | `y` | no `ECHO_EVT_TEMPERATURE`, GPIO5 unused |
| `CONFIG_ECHO_SENSORS_PAJ7620_ENABLED` | PAJ7620U2 air gestures | `y` | no `ECHO_EVT_AIR_GESTURE`, no extra I2C traffic |
| `CONFIG_ECHO_SENSORS_PAJ7620_INT_GPIO` | PAJ7620U2 INT pin: interrupts that drive the reads | `4` (project) / `-1` (Kconfig) | `-1` falls back to the 30 ms poll loop (gated by that line, or unconditional); with a pin the interrupt drives the reads and the boot log says which mode is active |
| `CONFIG_LOG_MAXIMUM_LEVEL_DEBUG` | DEBUG statements compiled into the image | `y` | `esp_log_level_set()` can no longer enable anything: every `ESP_LOGD` was removed at compile time |
| `CONFIG_ECHO_SENSORS_PAJ7620_SAFETY_READ_MS` | INT mode: slow self-healing read | `0` | `0` = strictly interrupt-driven: no periodic wakeups, no periodic log lines, and a lost edge stays unnoticed. `1000` restores the self-healing read and the counters used to tell "interrupt dead" from "no gesture" |
| `CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED` | TFLite "Hey Charlie" engine | `y` | engine glue not built and the TFLite runtime is not linked in (smaller image); note the `espressif__esp-tflite-micro` managed component still *compiles*, so build time is unchanged |
| `CONFIG_ECHO_STATUS_ENABLED` | Boot status screen (`echo_status`) | `y` | `echo_status_init()` no-ops; no status page (the panels keep the waiting message / Charlie UI) |
| `CONFIG_ECHO_DEBUG_ENABLED` | On-screen debug overlay (`echo_debug`) | `n` (Kconfig) / `y` (project) | `echo_debug_init()` no-ops; no gesture readout, and the `echo_gesture` tag stays at its normal level |
| `CONFIG_ECHO_WIFI_NTP_ENABLED` | SNTP once an IP is obtained (inside `echo_wifi`) | `y` | the clock stays at 1970, so the status "Time" row and `core.time.*` show "not synced" |
| `CONFIG_ECHO_SCREEN_ENABLED` | Kitchen screen with native C++ pages (`echo_screen`): 4 pages on the 10.1" panel (overview, recipes, courses, status), clock/ingredients on the 3.5" | `y` | no pages; both panels keep the `echo_ui` waiting message |
| `CONFIG_ECHO_SCREEN_HTTP_PORT` | Charlie REST API port (the WebSocket bridge is 9303) | `9300` | — |
| `CONFIG_ECHO_SCREEN_DATA_REFRESH_MS` | How often the recipe library is re-read over REST | `20000` | `2000` = poll hard, `600000` = 10 min |
| `CONFIG_ECHO_SCREEN_RECIPES_LIMIT` | Recipes kept in RAM (and shown on the recipes page) | `12` | `1`..`24` |
| `CONFIG_ECHO_SCREEN_SHOPPING_REFRESH` | How often the shopping list is re-read over REST — only while the Courses page is on screen | `30000` | `5000` = poll hard, `600000` = 10 min |
| `CONFIG_ECHO_SCREEN_SHOPPING_LIMIT` | Shopping items kept in RAM (and shown on the Courses page) | `24` | `1`..`32` |
| `CONFIG_ECHO_SCREEN_ACTIVE_REFRESH` | How often the active cooking session is re-read over REST (`GET /api/cook/<id>`) — only while the Cook page is on screen, plus once on entry | `20000` | `5000` = poll hard, `600000` = 10 min |
| `CONFIG_ECHO_SCREEN_USE_MOCK_DATA` | Seed a couple of timers/recipes at boot (bench, no server) | `y` | the model starts empty until the WebSocket push / REST read answers |
| `CONFIG_ECHO_SCREEN_HEADER_ENABLED` | Sticky header on the 10.1" panel: clock, Charlie's state, last answer (`echo_screen_header.cpp`) | `y` | no band; pages start at the top of the panel again |
| `CONFIG_ECHO_SCREEN_HEADER_HEIGHT` | Height of that band | `56` | — (reserved on every page as top padding) |
| `CONFIG_ECHO_SCREEN_HEADER_ANSWER_MS` | How long a server answer stays in the band | `8000` | `1000` = a glance only: the text clears about as fast as it appeared |
| `CONFIG_ECHO_SCREEN_HEADER_VOLUME` | Speaker-volume stepper in that band: `-` / value / `+` right of the clock (`echo_screen_header.cpp` → `echo_audio_set_volume()`) | `y` | no stepper; the level is whatever `CONFIG_ECHO_AUDIO_SPEAKER_VOLUME`/NVS holds |
| `CONFIG_ECHO_SCREEN_HEADER_VOLUME_STEP` | Volume change per tap on that stepper | `5` | `1` = finest, `25` = a quarter of the range per tap |
| `CONFIG_ECHO_AUDIO_VOLUME_PERSIST` | Remember the runtime speaker volume in NVS (`echo_audio`, key `spk_vol`) | `y` | the level resets to `CONFIG_ECHO_AUDIO_SPEAKER_VOLUME` on every boot |
| `CONFIG_ECHO_VOICE_PROCESSING_MAX_MS` | How long the band reports "waiting for the reply" after an utterance is sent | `20000` | `1000`/`120000` = the two ends: give up early, or keep the state for two minutes. Display only — a late reply is still played |

> `echo_core` (event bus, NVS, SPIFFS) and `echo_ui` (LVGL) are always compiled.
> `echo_ui` starts as long as **at least one** panel is up and only creates an
> LVGL display for panels that are actually ready, so turning the SPI panel off
> gives you a 10.1"-only UI automatically.
>
> `echo_status` is a one-shot sibling of `echo_screen`: 5 s after boot it paints a
> status page on the 10.1" (`ECHO_STATUS_DELAY_MS`/`_WINDOW_MS`; `_SHOW_AUX` also
> shows "Welcome to EchoCook" on the 3.5"), plays a short chime
> (`_PLAY_SOUND`, needs `echo_audio`) and then hands the screens back to
> `echo_screen`.
>
> `echo_debug` is the other diagnostic sibling and is persistent instead of
> one-shot: with `CONFIG_ECHO_DEBUG_ENABLED=y` it logs every gesture on the
> console (`ECHO_DEBUG_LOG_GESTURES`) and, when the on-screen HUD is enabled,
> writes the last recognised gesture in the corner of the 3.5" panel
> (`ECHO_DEBUG_GESTURE_OVERLAY` + `ECHO_DEBUG_GESTURE_PANEL`), raw sensor flags
> included, on that display's LVGL top layer so the Charlie UI is neither
> replaced nor blocked. The HUD is off in this project (logging only). It needs
> `echo_ui`; the PAJ7620U2 must be on for air gestures to reach it. Turn it off
> for a build that should show no diagnostics.


## Preset — STEP 1: 10.1" screen only

Everything except the 10.1" assembly off. This isolates the DSI bring-up, skips
the SDIO/RPC and sensor I2C traffic, and keeps the boot log easy to read.

| Symbol | Value |
| --- | --- |
| `CONFIG_ECHO_DISPLAY_DSI_ENABLED` | `y` |
| `CONFIG_ECHO_DISPLAY_TOUCH_ENABLED` | `y` |
| `CONFIG_ECHO_DISPLAY_SPI_ENABLED` | off |
| `CONFIG_ECHO_WIFI_ENABLED` | off |
| `CONFIG_ECHO_HA_ENABLED` | off |
| `CONFIG_ECHO_SENSORS_DHT22_ENABLED` | off |
| `CONFIG_ECHO_SENSORS_PAJ7620_ENABLED` | off |
| `CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED` | off |

The exact lines to end up with in `sdkconfig.esp32-p4-evboard`:

```
CONFIG_ECHO_DISPLAY_DSI_ENABLED=y
CONFIG_ECHO_DISPLAY_TOUCH_ENABLED=y
# CONFIG_ECHO_DISPLAY_SPI_ENABLED is not set
# CONFIG_ECHO_WIFI_ENABLED is not set
# CONFIG_ECHO_HA_ENABLED is not set
# CONFIG_ECHO_SENSORS_DHT22_ENABLED is not set
# CONFIG_ECHO_SENSORS_PAJ7620_ENABLED is not set
# CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED is not set
```

To also prove the panel with **no** I2C traffic, additionally set
`# CONFIG_ECHO_DISPLAY_TOUCH_ENABLED is not set`.

Expected boot log:

```
I (xxx) echo_display: JD9365 up: 800x1280 RGB888, fb 0x...
I (xxx) echo_display: display stack ready
I (xxx) app: panels: main=up aux=down
I (xxx) app: touch: up
I (xxx) echo_ui: LVGL 9.x ready (main=yes aux=no touch=yes)
```

The 10.1" shows the slate boot screen, then the recipe screen.

## Later steps — bring modules back one at a time

| Step | Turn on | Then check in the log |
| --- | --- | --- |
| 2 | `..._DISPLAY_SPI_ENABLED=y` | `aux=up`; the 3.5" shows the boot screen / UI |
| 3 | `..._SENSORS_DHT22_ENABLED=y` | `temperature: up` + `event: .. degC, .. %RH` every 5 s |
| 4 | `..._SENSORS_PAJ7620_ENABLED=y` | `gesture: up` + `event: air gesture N` (the 3.5" HUD is off; `echo_debug` logs gestures to the console with `CONFIG_ECHO_DEBUG_LOG_GESTURES=y`) |
| 5 | `..._WIFI_ENABLED=y` (+ SSID/password in the `echo_wifi` menu) | `wifi: online` (or `pending`) |
| 6 | `..._HA_ENABLED=y` (+ `CONFIG_ECHO_HA_SERVER_IP`) | `event: charlie server connected` |
| 7 | `..._WAKEWORD_ENGINE_ENABLED=y` | engine attaches; the TFLite runtime gets linked in |

## Caveats

* Turning a module off is a **safety net, not a fix**: a module that fails to
  bring up still logs its own error (`echo_display: DSI panel failed: ...`), so
  keep the boot log at hand when re-enabling one.
* `CONFIG_ECHO_WIFI_ENABLED=y` with no ESP-Hosted slave firmware on the C6 makes
  the hosted `esp_wifi_init()` block on RPC. Leave Wi-Fi off while testing
  displays.
* Editing `sdkconfig.esp32-p4-evboard` dirties git. Restore the committed
  baseline with `git checkout -- sdkconfig.esp32-p4-evboard`.
* Every module change triggers a full CMake reconfigure; the first build after a
  toggle is slower than an incremental one.

## Touch calibration (10.1")

The GT911 reports in the coordinate space the module vendor configured, and on this
10.1" module that space is **offset and compressed inside the panel**: a tap on the
display's bottom-left corner reads `(245,1045)` and one on the top-right reads
`(789,14)`, instead of `(0,1279)`/`(799,0)`. Handed to LVGL unmapped, every touch
lands tens to hundreds of pixels from the finger — a button that looks right and
never reacts — and an out-of-range tap used to be clamped onto the panel corner,
i.e. a press on a widget nobody touched.

The four `CONFIG_ECHO_DISPLAY_TOUCH_CAL_*` values are exactly those two readings,
which is what lets the driver map raw units to pixels (`echo_display_touch.cpp`).
With all four at `0` it falls back to the range the controller announces at boot,
and with no range either to 1:1. The decision is logged at boot:

```
echo_touch: controller 0x5D: id="911" …, range x<=1280 y<=1280, panel 800x1280
echo_touch: touch map: keep the axes; calibrated corners; controller x<=1280 y<=1280; display 800x1280
echo_touch: touch calibration: raw x 245..789 y 14..1045 equals the display's corners
```

To re-measure for another panel or batch, tap the four corners and read the
per-contact line (`contact status=… raw=(x,y) mapped=(x,y)`): `X_MIN`/`Y_MIN` come
from the top-left tap, `X_MAX`/`Y_MAX` from the bottom-right one.
`CONFIG_ECHO_DISPLAY_TOUCH_SWAP_XY` forces a 90-degree axis swap for a batch the
automatic detection (it compares the announced range with the panel) gets wrong;
`MIRROR_X`/`MIRROR_Y` flip the mapped position. Raw values the space cannot produce
are **dropped rather than clamped** — a clamped coordinate is a press on the wrong
widget.

`ECHO_UI_PROBE=1` on the Charlie server publishes a diagnostic page of five
800x250 targets as the main panel's default page; each logs
`tap on widget "probe-…"` when it is hit, which is the fastest way to tell "the
touch never reached the tree" from "the widget is not where it looks"
(see `docs/P1_SCREEN_DOCS.md`, §12.1).

## Build notes

* When `sdkconfig` differs from a Kconfig default the IDF build prints, once per
  option, e.g.
  `info: Default value for ECHO_WIFI_ENABLED in sdkconfig is n but it is y
  according to Kconfig. Using default value from sdkconfig (n).`
  This is **expected and harmless**: the `sdkconfig` value (here `n`) wins, which
  is exactly what a toggle wants. No action required.
* If a build dies with `ModuleNotFoundError: No module named
  'SCons.Tool.FortranCommon'`, run `python scripts/fix_pio_tool_scons.py` (see
  `docs/P0_INFRASTRUCTURE.md`, "Toolchain"). pioarduino reinstalls `tool-scons`
  whenever the PlatformIO Core version changes, which re-triggers the bug.
* Verified: the STEP 1 preset above builds clean —
  `RAM 30.5% (156224 / 512000 B)`, `Flash 4.4% (745472 B)`,
  `firmware.factory.bin` produced (`[SUCCESS]`).
* Prefer the PlatformIO Core in `~/.platformio/penv`
  (`~/.platformio/penv/Scripts/pio.exe`, or `python -m platformio` from that
  interpreter). The ambient `pio` on `PATH` is a *different, older* Core; when its
  Python version disagrees with the penv it wipes and tries to recreate the penv,
  which can fail and leave the toolchain broken.
