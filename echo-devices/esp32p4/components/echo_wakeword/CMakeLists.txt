# echo_wakeword — "Hey Charlie" wake word policy layer.
#
# The policy code (buffering, threshold, cooldown, dispatch) is always built. The model
# engine is optional: enable CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED in menuconfig and drop the
# trained engine implementation into engines/ (see README.md). Without it the component
# compiles and runs in buffer-only mode.

set(ww_sources "echo_wakeword.cpp")
set(ww_requires esp_timer)

# Bench aid: a loudness gate that stands in for the trained model so the whole
# microphone -> Charlie -> speaker path can be exercised before hey_charlie.tflite
# exists. Exports echo_wakeword_mock_engine (include/echo_wakeword_mock.h). It
# needs no extra managed components.
if(CONFIG_ECHO_WAKEWORD_TEST_ENGINE)
    list(APPEND ww_sources "engines/mock_engine.cpp")
endif()

if(CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED)
    set(ww_engine_source "${CMAKE_CURRENT_LIST_DIR}/engines/tflite_engine.cpp")
    if(NOT EXISTS "${ww_engine_source}")
        message(FATAL_ERROR
            "CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED is set but engines/tflite_engine.cpp is "
            "missing. Either add the trained 'hey_charlie' engine there or disable "
            "CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED (menuconfig -> echo_wakeword).")
    endif()
    list(APPEND ww_sources "engines/tflite_engine.cpp")

    # Vendored TFLite-Micro audio frontend (run scripts/fetch_microfrontend.sh once). Its
    # .cc sources are compiled here; the include root is added below so the "tensorflow/..."
    # and "kissfft/..." include paths inside those sources resolve.
    set(ww_mf "${CMAKE_CURRENT_LIST_DIR}/engines/microfrontend")
    set(ww_mf_lib "${ww_mf}/tensorflow/lite/experimental/microfrontend/lib")
    set(ww_mf_sources
        "${ww_mf_lib}/fft.cc"                "${ww_mf_lib}/fft_util.cc"
        "${ww_mf_lib}/filterbank.cc"         "${ww_mf_lib}/filterbank_util.cc"
        "${ww_mf_lib}/frontend.cc"           "${ww_mf_lib}/frontend_util.cc"
        "${ww_mf_lib}/log_lut.cc"            "${ww_mf_lib}/log_scale.cc"
        "${ww_mf_lib}/log_scale_util.cc"
        "${ww_mf_lib}/noise_reduction.cc"    "${ww_mf_lib}/noise_reduction_util.cc"
        "${ww_mf_lib}/pcan_gain_control.cc"  "${ww_mf_lib}/pcan_gain_control_util.cc"
        "${ww_mf_lib}/window.cc"             "${ww_mf_lib}/window_util.cc"
        # kissfft is compiled through its fixed-16 namespace wrapper, which
        # #includes the raw kissfft/*.cc sources (so those are NOT compiled
        # directly here). The frontend calls kissfft_fixed16::kiss_fftr().
        "${ww_mf_lib}/kiss_fft_int16.cc"
    )
    foreach(mf_src ${ww_mf_sources})
        if(NOT EXISTS "${mf_src}")
            message(FATAL_ERROR
                "Audio frontend not vendored (missing ${mf_src}). Run "
                "wakeword/scripts/fetch_microfrontend.sh once, then rebuild.")
        endif()
    endforeach()
    list(APPEND ww_sources ${ww_mf_sources})

    # Managed components from the registry keep their namespace prefix in the IDF build
    # system ("espressif__esp-tflite-micro"), while esp_partition is a core IDF component.
    # The registry entries themselves are declared in src/idf_component.yml.
    list(APPEND ww_requires
        "espressif__esp-tflite-micro"
        "esp_partition"
    )
endif()

idf_component_register(
    SRCS ${ww_sources}
    INCLUDE_DIRS "include"
    PRIV_REQUIRES ${ww_requires}
)

if(CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED)
    # The PlatformIO/ESP-IDF integration used here resolves PRIV_REQUIRES at link time but
    # does not propagate the dependency include directories into this component's own
    # compile commands. Add them explicitly so tflite_engine.cpp sees the TFLite-Micro,
    # esp-dsp and esp_partition headers. Paths mirror each component's INCLUDE_DIRS.
    set(ww_managed "${CMAKE_CURRENT_LIST_DIR}/../../managed_components")
    target_include_directories(${COMPONENT_LIB} PRIVATE
        "${ww_managed}/espressif__esp-tflite-micro"
        "${ww_managed}/espressif__esp-tflite-micro/third_party/flatbuffers/include"
        "${ww_managed}/espressif__esp-tflite-micro/third_party/gemmlowp"
        "${ww_managed}/espressif__esp-tflite-micro/third_party/ruy"
        # NOTE: do NOT add esp-tflite-micro's third_party/kissfft here. The vendored
        # microfrontend ships its own kissfft (engines/microfrontend/kissfft); putting
        # the managed copy on this include path makes the fixed-16 wrapper pull in two
        # different _kiss_fft_guts.h files inside namespace kissfft_fixed16 (redefinition).
        "${CMAKE_CURRENT_LIST_DIR}/engines/microfrontend"
        # The vendored microfrontend's kiss_fft_int16.h/.cc include the raw
        # kissfft headers/sources by bare name ("kiss_fft.h", "tools/kiss_fftr.h"),
        # so this directory must be on the include path.
        "${CMAKE_CURRENT_LIST_DIR}/engines/microfrontend/kissfft"
        "${IDF_PATH}/components/esp_partition/include"
        "${IDF_PATH}/components/heap/include"
        "${IDF_PATH}/components/log/include"
    )
endif()
