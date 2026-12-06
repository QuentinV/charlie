"""
PlatformIO extra script: flash the wake-word model into the 'model' partition.

The espressif32 platform's `board_upload.flash_extra_images` option is
Arduino-only (it resolves paths inside ARDUINO_FRAMEWORK_DIR / variants/tasmota)
and this project uses the ESP-IDF framework, so there is no ini-only key that
flashes a raw blob at a custom offset. This script adds one custom target:

    pio run -e esp32-p4-evboard -t upload_model --upload-port COMx

It reuses the platform's own esptool uploader ($UPLOADER), chip ($BOARD_MCU =
esp32p4) and the `upload_speed` baud. The model offset must match the "model"
partition in partitions.csv (0x810000). A custom target has no port
auto-detection, so pass --upload-port or set `upload_port` in platformio.ini.

This flashes ONLY the model. Firmware still goes out with the normal
`pio run -e esp32-p4-evboard -t upload`; the model partition is never touched by
an app upload and never by an OTA.
"""
import os

Import("env")

# Offset of the "model" partition (data subtype 0x40) in partitions.csv.
MODEL_OFFSET = "0x810000"
MODEL_FILE = os.path.join(env.subst("$PROJECT_DIR"), "hey_charlie.tflite")

if not os.path.isfile(MODEL_FILE):
    print("warning: wake-word model not found: %s" % MODEL_FILE)

# Same shape as the platform's own UPLOADCMD: esptool via the resolved uploader,
# with $UPLOADER / $UPLOAD_PORT substituted by SCons when the target runs.
env.Replace(
    MODEL_UPLOADCMD=(
        '$UPLOADER --chip $BOARD_MCU --port "$UPLOAD_PORT" --baud $UPLOAD_SPEED '
        'write-flash -z %s "%s"' % (MODEL_OFFSET, MODEL_FILE)
    )
)

env.AddCustomTarget(
    name="upload_model",
    dependencies=None,
    actions=[env.VerboseAction("$MODEL_UPLOADCMD", "Flashing wake-word model")],
    title="Upload wake-word model",
    description="Flash hey_charlie.tflite into the 'model' partition (0x810000)",
)
