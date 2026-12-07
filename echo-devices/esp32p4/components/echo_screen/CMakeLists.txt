# echo_screen — native kitchen UI for Echo-Cook.
#
# The pages are built in C++ (no JSON bundle is pulled from Charlie):
#   echo_screen.cpp         core: nav queue, service hook, gesture routing
#   echo_screen_pages.cpp   the three 10.1" pages + nav bar + widgets
#   echo_screen_aux.cpp     the 3.5" panel (clock / ingredients)
#   echo_screen_header.cpp  10.1" sticky header (top layer)
#   echo_screen_data.cpp    the in-RAM model (timers/recipes/active) + mock seed
#   echo_screen_rest.cpp    the small REST task (recipes, cook.* actions)
#
# Data paths: timers arrive over the WebSocket (ECHO_EVT_TIMERS, parsed by
# echo_ha); recipes and the cooking session come from the REST API.

idf_component_register(
    SRCS "echo_screen.cpp"
         "echo_screen_pages.cpp"
         "echo_screen_aux.cpp"
         "echo_screen_header.cpp"
         "echo_screen_data.cpp"
         "echo_screen_rest.cpp"
    INCLUDE_DIRS "include"
    PRIV_INCLUDE_DIRS "."
    REQUIRES lvgl echo_ui echo_core echo_display echo_power json esp_http_client
    # Private: only this component's own sources reach into them — the WS client,
    # the voice state, the speaker volume, the sensors and the Wi-Fi status.
    PRIV_REQUIRES echo_ha echo_voice echo_audio echo_sensors echo_wifi
)
