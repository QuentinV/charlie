# echo_core — shared plumbing for Echo-Cook.
#
# Owns the FreeRTOS event bus, NVS-backed settings and the SPIFFS "storage"
# partition (UTF-8 recipe text). Every other component talks to the UI through
# the event bus instead of calling display drivers directly.

idf_component_register(
    SRCS "echo_event_bus.cpp"
         "echo_storage.cpp"
         "echo_heap.cpp"
    INCLUDE_DIRS "include"
    # "heap" is for the PSRAM-first allocators in echo_heap.cpp, "json" because
    # that file installs the cJSON hooks that keep the bundle tree off the
    # internal heap.
    REQUIRES esp_event nvs_flash spiffs esp_partition heap json
)
