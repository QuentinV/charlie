/*
 * PSRAM-first allocations for the UI bundle.
 *
 * The ESP32-P4 has megabytes of PSRAM and a few hundred kilobytes of internal
 * RAM, while the size of a UI bundle is decided by the template a designer
 * wrote, not by the firmware. A cJSON tree for a 35 KB bundle is ~5000 nodes,
 * and every node plus its duplicated key string is a small allocation: several
 * hundred kilobytes that the internal pool cannot hold.
 *
 * Plain malloc() is the wrong tool for that memory on this chip. With
 * CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL=16384 every block under 16 KB is served
 * from internal RAM first, so a bundle tree eats the internal pool down to the
 * last kilobytes instead of falling back to PSRAM. The rest of the system then
 * fails in a way that looks nothing like the cause: newlib's fopen() creates a
 * mutex from the internal heap and, when xQueueCreateMutex() returns NULL,
 * locks.c calls abort() - so saving the bundle cache panics the device right
 * after the parser reports success.
 *
 * Everything that lives as long as a bundle therefore comes from PSRAM here,
 * and the cJSON hooks are pointed at the same pool so the whole parse tree
 * follows. Memory that has to be DMA-visible or ISR-safe must keep using plain
 * malloc(); do not use these helpers for network buffers or driver objects.
 */
#pragma once

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/** malloc() from PSRAM; falls back to internal RAM (with one warning) if PSRAM is short. */
void *echo_malloc_psram(size_t size);

/** calloc() from PSRAM; falls back to internal RAM as above. */
void *echo_calloc_psram(size_t count, size_t size);

/**
 * Release a block from either allocator above.
 *
 * heap_caps_free() resolves the owning region, so this is also correct for a
 * block that came back from the internal-RAM fallback.
 */
void echo_free_psram(void *ptr);

/**
 * Point cJSON's allocator at PSRAM (idempotent, call before parsing).
 *
 * The hook is process-wide, which is what we want: every tree this firmware
 * parses - bundle, revision, Home Assistant payloads - is transient model data,
 * not something a driver needs in internal RAM. Trees parsed before the hook is
 * installed are still freed correctly, because the free side is heap_caps_free().
 */
void echo_json_prefer_psram(void);

#ifdef __cplusplus
}
#endif