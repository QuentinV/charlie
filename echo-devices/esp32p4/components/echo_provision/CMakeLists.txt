# echo_provision — captive "setup portal" served on the echo_wifi setup SoftAP.
#
# Owns the HTTP server and the HTML form only. Wi-Fi credentials are written
# through echo_wifi and the Charlie address through echo_ha, so each component
# keeps its own NVS layout. esp_http_server is a core IDF component.

idf_component_register(
    SRCS "echo_provision.cpp"
    INCLUDE_DIRS "include"
    REQUIRES echo_core echo_wifi echo_ha esp_http_server esp_netif
)
