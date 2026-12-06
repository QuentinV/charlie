# echo_debug — on-screen debug overlay for Echo-Cook.
#
# A bring-up aid gated by CONFIG_ECHO_DEBUG_ENABLED: it subscribes to the gesture
# events and paints the last recognised gesture on the LVGL top layer of one
# panel (the 3.5" aux panel by default), so a gesture can be checked without a
# serial console. It reuses echo_ui's LVGL lock, displays and fonts — a sibling of
# echo_status rather than a second UI owner.

idf_component_register(
    SRCS "echo_debug.cpp"
    INCLUDE_DIRS "include"
    REQUIRES lvgl echo_ui echo_core echo_display esp_timer
)
