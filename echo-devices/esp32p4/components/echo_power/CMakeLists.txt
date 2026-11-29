# echo_power — panel idle-sleep policy for Echo-Cook.
#
# Owns when the two panels' backlights are lit: the 10.1" main panel sleeps after
# a period with no recorded user action (wake word, touch, air gesture), and the
# 3.5" aux panel only lights up when the active UI template targets it. It is the
# only component that calls echo_display_set_backlight(); echo_screen feeds it the
# "this panel has a page" hint and the event bus supplies the wake triggers.

idf_component_register(
    SRCS "echo_power.cpp"
    INCLUDE_DIRS "include"
    REQUIRES echo_core echo_display esp_timer
)
