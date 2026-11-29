# echo_ota — over-the-air firmware update.
#
# Handles ECHO_EVT_OTA_REQUESTED (posted by echo_ha when the server sends the
# "OTA" command): downloads the binary published for this device type from the
# Charlie HTTP API and flashes it with esp_https_ota(), then reboots. The server
# host comes from echo_ha, so both components agree on which server to talk to.
# esp_https_ota pulls in esp_http_client and app_update; they are listed
# explicitly, like the other components list their IDF dependencies.

idf_component_register(
    SRCS "echo_ota.cpp"
    INCLUDE_DIRS "include"
    REQUIRES echo_core echo_ha esp_https_ota esp_http_client app_update
)
