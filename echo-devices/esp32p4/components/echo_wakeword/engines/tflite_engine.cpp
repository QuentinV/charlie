/*
 * TFLite-Micro "Hey Charlie" scoring engine for echo_wakeword — microWakeWord streaming.
 *
 * Pipeline, per call to score():
 *
 *   window[640] (40 ms, 16 kHz mono int16)
 *      -> take the newest 160 samples (10 ms)
 *      -> TFLite-Micro audio frontend (30 ms window, 40 channels, PCAN + noise
 *         reduction + log scale) -> one 40-channel uint16 slice
 *      -> quantise this slice into the model input tensor at slot `slice_idx`
 *      -> every `stride` slices: Invoke() the model, dequantise output
 *
 * This is microWakeWord's streaming contract: input [1, stride, 40] int8, internal state in
 * TFLite resource variables, invoked once per `stride` hops (stride is read from the model).
 * The frontend is configured identically to microWakeWord's pymicro-features wrapper, so the
 * on-device features match training. See docs/wake-word-firmware-rework.md.
 */

#include "sdkconfig.h"

#if CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED

#include <math.h>
#include <string.h>
#include <new>          /* placement new for the interpreter and op resolver */

#include "esp_log.h"
#include "esp_partition.h"
#include "esp_heap_caps.h"

/* TFLite-Micro audio frontend (the exact feature extractor microWakeWord trains with).
 * Vendored under engines/microfrontend by wakeword/scripts/fetch_microfrontend.sh. */
extern "C" {
#include "tensorflow/lite/experimental/microfrontend/lib/frontend.h"
#include "tensorflow/lite/experimental/microfrontend/lib/frontend_util.h"
}

#include "tensorflow/lite/micro/micro_allocator.h"
#include "tensorflow/lite/micro/micro_interpreter.h"
#include "tensorflow/lite/micro/micro_mutable_op_resolver.h"
#include "tensorflow/lite/micro/micro_resource_variable.h"
/* esp-tflite-micro keeps the flatbuffer schema under tensorflow/lite/micro/schema/
 * (not tensorflow/lite/schema/), and defines TFLITE_SCHEMA_VERSION in micro_interpreter.h
 * (already included above). */
#include "tensorflow/lite/micro/schema/schema_generated.h"

#include "echo_wakeword.h"
#include "echo_wakeword_tflite.h"

static const char *TAG = "ww_tflite";

#ifndef M_PI
#  define M_PI 3.14159265358979323846
#endif

/* ------------------------------------------------------------------------------------------
 * Feature configuration — the TFLite-Micro audio frontend, configured exactly as
 * microWakeWord's pymicro-features wrapper does (so on-device features match training):
 *   16 kHz, 30 ms window, 10 ms step, 40 channels, PCAN + noise reduction + log scale.
 * score() is called once per 10 ms hop and feeds the newest 160 samples (10 ms) to the
 * frontend, producing one 40-channel slice; `stride` slices are accumulated into the model
 * input tensor before each Invoke(). The model carries its own state in resource variables.
 * ---------------------------------------------------------------------------------------- */
#define WW_SAMPLE_RATE_HZ        16000
#define WW_MEL_BINS              40      /* channels per slice (must equal the model's)    */
#define WW_FRONTEND_HOP_SAMPLES  160     /* 10 ms @ 16 kHz fed to the frontend per call     */
#define WW_FRONTEND_STEP_MS      10
#define WW_FRONTEND_WINDOW_MS    30
#define WW_FEATURE_SCALE         0.0390625f   /* uint16 feature -> float (1 / 25.6)         */

/* Model plumbing. */
#define WW_MODEL_PARTITION   "model"
#define WW_ARENA_BYTES       (96 * 1024)   /* tensor arena; size to the model's report   */
#define WW_VAR_ARENA_BYTES   (4 * 1024)    /* resource-variable arena (streaming state)  */
#define WW_MAX_RES_VARS      20            /* max resource variables the model uses      */

/* ------------------------------------------------------------------------------------------
 * State. Everything lives here; the engine is single-task by contract, so no locking.
 * ---------------------------------------------------------------------------------------- */
typedef struct {
    /* model */
    const esp_partition_t        *partition;
    esp_partition_mmap_handle_t   mmap_handle;
    const void                   *model_data;
    size_t                        model_len;

    /* interpreter: placement-new'd into static storage, never heap-allocated */
    tflite::MicroInterpreter     *interpreter;
    tflite::MicroMutableOpResolver<24> *resolver;
    uint8_t                      *arena;
    size_t                        arena_size;

    /* streaming state: the model keeps its own state in resource variables */
    uint8_t                      *var_arena;
    tflite::MicroAllocator       *allocator;
    tflite::MicroResourceVariables *resource_vars;
    int                           stride;   /* slices consumed per Invoke (from the model) */

    int      slice_idx; /* slices written for the next Invoke                      */
    bool     ready;
    float    last_score;
    float    threshold;
} ww_engine_state_t;

static ww_engine_state_t s_ww;

/* Placement-new storage for the interpreter and resolver (both are large; keeping them in
 * .bss avoids fragmenting the heap and keeps init deterministic). */
alignas(16) static uint8_t s_interp_storage[sizeof(tflite::MicroInterpreter)];
alignas(16) static uint8_t s_resolver_storage[sizeof(tflite::MicroMutableOpResolver<24>)];

/* Embedded-model fallback. If the build embeds a model with
 *     target_add_binary_data(echo_wakeword "models/hey_charlie.tflite" BINARY)
 * these weak symbols exist; otherwise they are NULL and the partition is used instead. */
extern const uint8_t hey_charlie_tflite_start[] asm("_binary_hey_charlie_tflite_start") __attribute__((weak));
extern const uint8_t hey_charlie_tflite_end[]   asm("_binary_hey_charlie_tflite_end")   __attribute__((weak));

/* ------------------------------------------------------------------------------------------
 * Audio frontend: the TFLite-Micro microfrontend, configured exactly like microWakeWord's
 * pymicro-features wrapper. FrontendPopulateState() builds the window/filterbank/FFT state
 * (allocated internally); FrontendProcessSamples() yields 40 uint16 channels per 10 ms.
 * ---------------------------------------------------------------------------------------- */

static struct FrontendState s_fe_state;
static bool                s_fe_ready;

static void frontend_init(void)
{
    struct FrontendConfig cfg;
    FrontendFillConfigWithDefaults(&cfg);

    /* Mirror rhasspy/pymicro-features src/micro_features.cpp exactly. */
    cfg.window.size_ms = WW_FRONTEND_WINDOW_MS;
    cfg.window.step_size_ms = WW_FRONTEND_STEP_MS;

    cfg.filterbank.num_channels = WW_MEL_BINS;
    cfg.filterbank.lower_band_limit = 125.0f;
    cfg.filterbank.upper_band_limit = 7500.0f;

    cfg.noise_reduction.smoothing_bits = 10;
    cfg.noise_reduction.even_smoothing = 0.025f;
    cfg.noise_reduction.odd_smoothing = 0.06f;
    cfg.noise_reduction.min_signal_remaining = 0.05f;

    cfg.pcan_gain_control.enable_pcan = 1;
    cfg.pcan_gain_control.strength = 0.95f;
    cfg.pcan_gain_control.offset = 80.0f;
    cfg.pcan_gain_control.gain_bits = 21;

    cfg.log_scale.enable_log = 1;
    cfg.log_scale.scale_shift = 6;

    if (!FrontendPopulateState(&cfg, &s_fe_state, WW_SAMPLE_RATE_HZ)) {
        ESP_LOGE(TAG, "FrontendPopulateState failed (out of memory)");
        s_fe_ready = false;
        return;
    }
    s_fe_ready = true;
}

/* Feed the newest WW_FRONTEND_HOP_SAMPLES of the window to the frontend and copy the 40
 * uint16 channels into `out`. Returns false while the frontend is still warming up (it needs
 * a full 30 ms window before the first slice). */
static bool frontend_slice(const int16_t *window, size_t samples, uint16_t *out)
{
    if (!s_fe_ready || window == NULL || samples < WW_FRONTEND_HOP_SAMPLES) {
        return false;
    }

    const int16_t *src = window + (samples - WW_FRONTEND_HOP_SAMPLES);
    size_t samples_read = 0;
    struct FrontendOutput fo = FrontendProcessSamples(&s_fe_state, src,
                                                      WW_FRONTEND_HOP_SAMPLES, &samples_read);
    if (fo.size != WW_MEL_BINS || fo.values == NULL) {
        return false;
    }
    memcpy(out, fo.values, sizeof(uint16_t) * WW_MEL_BINS);
    return true;
}

/* ------------------------------------------------------------------------------------------
 * Model loading. Partition "model" first (OTA-updatable), embedded blob as fallback.
 * ---------------------------------------------------------------------------------------- */

static esp_err_t locate_model(void)
{
    /* 1. Flash partition. The project's partitions.csv declares a data partition named
     *    "model" (data subtype 0x40); it is looked up by name, so its offset is free to
     *    change. Falls through to the embedded blob if absent. */
    s_ww.partition = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_ANY,
                                              WW_MODEL_PARTITION);
    if (s_ww.partition != NULL) {
        const void *mapped = NULL;
        esp_err_t err = esp_partition_mmap(s_ww.partition, 0, s_ww.partition->size,
                                           ESP_PARTITION_MMAP_DATA, &mapped, &s_ww.mmap_handle);
        if (err != ESP_OK) {
            ESP_LOGE(TAG, "mmap of '%s' failed: %s", WW_MODEL_PARTITION, esp_err_to_name(err));
            s_ww.partition = NULL;
            return err;
        }
        s_ww.model_data = mapped;
        s_ww.model_len  = s_ww.partition->size;
        ESP_LOGI(TAG, "model mapped from partition '%s' (%u bytes)",
                 WW_MODEL_PARTITION, (unsigned)s_ww.model_len);
        return ESP_OK;
    }

    /* 2. Embedded blob. The weak symbols exist only when the model was added to the build
     *    with target_add_binary_data(); otherwise the comparison below sees NULL. */
    if (hey_charlie_tflite_start != NULL) {
        s_ww.model_data = hey_charlie_tflite_start;
        s_ww.model_len  = (size_t)(hey_charlie_tflite_end - hey_charlie_tflite_start);
        ESP_LOGI(TAG, "model taken from embedded blob (%u bytes)", (unsigned)s_ww.model_len);
        return ESP_OK;
    }

    ESP_LOGE(TAG, "no model: partition '%s' not found and no embedded blob linked",
             WW_MODEL_PARTITION);
    return ESP_ERR_NOT_FOUND;
}

/* Total element count of a tensor, ignoring leading/trailing 1s in the shape. */
static size_t tensor_element_count(const TfLiteTensor *t)
{
    size_t n = 1;
    for (int i = 0; i < t->dims->size; i++) {
        n *= (size_t)t->dims->data[i];
    }
    return n;
}

/* microWakeWord streaming models take [1, stride, 40] (or [1, stride, 40, 1]) int8 and
 * return a single probability. Derive `stride` from the input tensor so the engine adapts
 * to whatever the trained model exposes. */
static esp_err_t validate_io(void)
{
    TfLiteTensor *in  = s_ww.interpreter->input(0);
    TfLiteTensor *out = s_ww.interpreter->output(0);
    if (in == NULL || out == NULL) {
        ESP_LOGE(TAG, "model exposes no input/output tensor");
        return ESP_ERR_INVALID_ARG;
    }

    const int dims = in->dims->size;
    int mel_bins = -1;
    int stride   = -1;
    if (dims == 3) {                 /* [1, stride, mel]      */
        stride   = in->dims->data[1];
        mel_bins = in->dims->data[2];
    } else if (dims == 4) {          /* [1, stride, mel, 1]   */
        stride   = in->dims->data[1];
        mel_bins = in->dims->data[2];
    } else if (dims == 2) {          /* [stride, mel]         */
        stride   = in->dims->data[0];
        mel_bins = in->dims->data[1];
    } else {
        ESP_LOGE(TAG, "unexpected input rank %d (want a microWakeWord streaming model)", dims);
        return ESP_ERR_INVALID_SIZE;
    }

    if (mel_bins != WW_MEL_BINS) {
        ESP_LOGE(TAG, "model has %d mel bins, engine has %d", mel_bins, WW_MEL_BINS);
        return ESP_ERR_INVALID_SIZE;
    }
    if (stride < 1 || stride > 16) {
        ESP_LOGE(TAG, "implausible model stride %d", stride);
        return ESP_ERR_INVALID_SIZE;
    }
    if (in->type != kTfLiteInt8 && in->type != kTfLiteFloat32) {
        ESP_LOGE(TAG, "unsupported input type %d (want int8 or float32)", (int)in->type);
        return ESP_ERR_INVALID_ARG;
    }
    if (tensor_element_count(out) != 1) {
        ESP_LOGE(TAG, "output has %u elements, expected 1 (single confidence)",
                 (unsigned)tensor_element_count(out));
        return ESP_ERR_INVALID_SIZE;
    }
    if (out->type != kTfLiteInt8 && out->type != kTfLiteUInt8 && out->type != kTfLiteFloat32) {
        ESP_LOGE(TAG, "unsupported output type %d", (int)out->type);
        return ESP_ERR_INVALID_ARG;
    }

    s_ww.stride = stride;
    s_ww.slice_idx = 0;
    ESP_LOGI(TAG, "model IO ok: in rank %d, %u elems, stride %d, %d mel, out type %d",
             dims, (unsigned)tensor_element_count(in), stride, mel_bins, (int)out->type);
    return ESP_OK;
}

/* ------------------------------------------------------------------------------------------
 * Allocation helpers. Hot-path buffers go to internal RAM (touched every 10 ms); the large
 * read-mostly filterbank goes to PSRAM when available. The tensor arena goes to PSRAM first:
 * the streaming CNN's arena is tens of KB and internal RAM is better spent on the audio path.
 * ---------------------------------------------------------------------------------------- */

static void *alloc_prefer_psram(size_t bytes)
{
    void *p = heap_caps_aligned_alloc(16, bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (p == NULL) {
        ESP_LOGW(TAG, "PSRAM allocation of %u bytes failed, falling back to internal RAM",
                 (unsigned)bytes);
        p = heap_caps_aligned_alloc(16, bytes, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    }
    return p;
}

static void release_buffers(void)
{
    heap_caps_free(s_ww.arena);
    heap_caps_free(s_ww.var_arena);
    s_ww.arena     = NULL;
    s_ww.var_arena = NULL;

    if (s_fe_ready) {
        FrontendFreeStateContents(&s_fe_state);
        s_fe_ready = false;
    }
}

static void engine_deinit(void);   /* defined below; used by the init failure paths */

/* Build the interpreter, allocate tensors and verify the IO contract. Split out of engine_init()
 * only to keep each function short enough to read; it is always called from there. */
static esp_err_t engine_start_interpreter(const tflite::Model *model)
{
    /* Op resolver. microWakeWord streaming models use the resource-variable ops
     * (CallOnce/VarHandle/ReadVariable/AssignVariable) plus the streaming tensor ops
     * (StridedSlice/Concatenation/Quantize/SplitV/Pad/Pack). A missing op fails loudly at
     * AllocateTensors()/Invoke() with "Didn't find op for builtin opcode". */
    s_ww.resolver = new (s_resolver_storage) tflite::MicroMutableOpResolver<24>();

    /* Register one op at a time. The AddXxx() helpers each take an optional
     * const TFLMRegistration& argument, so they cannot be stored in a table of plain
     * member-function pointers; explicit calls keep this obvious and version-proof. */
    struct op_registration {
        TfLiteStatus status;
        const char  *name;
    };
    const op_registration kOps[] = {
        { s_ww.resolver->AddConv2D(),          "Conv2D"           },
        { s_ww.resolver->AddDepthwiseConv2D(), "DepthwiseConv2D"  },
        { s_ww.resolver->AddFullyConnected(),  "FullyConnected"   },
        { s_ww.resolver->AddReshape(),         "Reshape"          },
        { s_ww.resolver->AddSoftmax(),         "Softmax"          },
        { s_ww.resolver->AddLogistic(),        "Logistic"         },
        { s_ww.resolver->AddAdd(),             "Add"              },
        { s_ww.resolver->AddMul(),             "Mul"              },
        { s_ww.resolver->AddMean(),            "Mean"             },
        { s_ww.resolver->AddMaxPool2D(),       "MaxPool2D"        },
        { s_ww.resolver->AddAveragePool2D(),   "AveragePool2D"    },
        { s_ww.resolver->AddRelu(),            "Relu"             },
        /* streaming-model ops */
        { s_ww.resolver->AddCallOnce(),        "CallOnce"         },
        { s_ww.resolver->AddVarHandle(),       "VarHandle"        },
        { s_ww.resolver->AddReadVariable(),    "ReadVariable"     },
        { s_ww.resolver->AddAssignVariable(),  "AssignVariable"   },
        { s_ww.resolver->AddStridedSlice(),    "StridedSlice"     },
        { s_ww.resolver->AddConcatenation(),   "Concatenation"    },
        { s_ww.resolver->AddQuantize(),        "Quantize"         },
        { s_ww.resolver->AddSplitV(),          "SplitV"           },
        { s_ww.resolver->AddPad(),             "Pad"              },
        { s_ww.resolver->AddPack(),            "Pack"             },
    };
    for (size_t i = 0; i < sizeof(kOps) / sizeof(kOps[0]); i++) {
        if (kOps[i].status != kTfLiteOk) {
            ESP_LOGE(TAG, "failed to register op %s", kOps[i].name);
            engine_deinit();
            return ESP_ERR_INVALID_ARG;
        }
    }

    /* microWakeWord models keep streaming state in TFLite *resource variables*, so the
     * interpreter needs a MicroAllocator + MicroResourceVariables over the variable arena. */
    s_ww.allocator = tflite::MicroAllocator::Create(s_ww.var_arena, WW_VAR_ARENA_BYTES);
    if (s_ww.allocator == NULL) {
        ESP_LOGE(TAG, "MicroAllocator::Create failed");
        engine_deinit();
        return ESP_ERR_NO_MEM;
    }
    s_ww.resource_vars = tflite::MicroResourceVariables::Create(s_ww.allocator, WW_MAX_RES_VARS);
    if (s_ww.resource_vars == NULL) {
        ESP_LOGE(TAG, "MicroResourceVariables::Create failed");
        engine_deinit();
        return ESP_ERR_NO_MEM;
    }

    /* Placement-new into static storage: no heap fragmentation and the object lives as long
     * as the engine. A second init() is rejected above, so this storage is never reused. */
    s_ww.interpreter = new (s_interp_storage)
        tflite::MicroInterpreter(model, *s_ww.resolver, s_ww.arena, s_ww.arena_size,
                                 s_ww.resource_vars);

    if (s_ww.interpreter->AllocateTensors() != kTfLiteOk) {
        ESP_LOGE(TAG, "AllocateTensors failed - arena too small (%u bytes) or an op is missing",
                 (unsigned)s_ww.arena_size);
        engine_deinit();
        return ESP_ERR_NO_MEM;
    }

    esp_err_t err = validate_io();
    if (err != ESP_OK) {
        engine_deinit();
        return err;
    }

    s_ww.ready = true;
    ESP_LOGI(TAG, "engine ready: %u/%u arena bytes used, threshold %.2f",
             (unsigned)s_ww.interpreter->arena_used_bytes(), (unsigned)s_ww.arena_size,
             (double)s_ww.threshold);
    return ESP_OK;
}

/* ------------------------------------------------------------------------------------------
 * Engine init.
 * ---------------------------------------------------------------------------------------- */

static esp_err_t engine_init(float threshold)
{
    if (s_ww.ready) {
        ESP_LOGW(TAG, "engine already initialised");
        return ESP_ERR_INVALID_STATE;
    }
    memset(&s_ww, 0, sizeof(s_ww));
    s_ww.threshold = threshold;

    /* 1. Audio frontend (allocates its own window/filterbank/FFT state internally). */
    frontend_init();
    if (!s_fe_ready) {
        return ESP_ERR_NO_MEM;
    }

    /* 2. Model blob. */
    esp_err_t err = locate_model();
    if (err != ESP_OK) {
        release_buffers();
        return err;
    }

    const tflite::Model *model = tflite::GetModel(s_ww.model_data);
    if (model->version() != TFLITE_SCHEMA_VERSION) {
        ESP_LOGE(TAG, "model schema %lu != runtime schema %d - regenerate the .tflite with "
                      "the same TFLite version used by esp-tflite-micro",
                 (unsigned long)model->version(), (int)TFLITE_SCHEMA_VERSION);
        engine_deinit();
        return ESP_ERR_INVALID_VERSION;
    }

    /* 4. Tensor arena + resource-variable arena. microWakeWord models keep their streaming
     *    state in TFLite resource variables, which need their own 16-byte-aligned arena. */
    s_ww.arena_size = WW_ARENA_BYTES;
    s_ww.arena = (uint8_t *)alloc_prefer_psram(s_ww.arena_size);
    if (s_ww.arena == NULL) {
        ESP_LOGE(TAG, "tensor arena allocation failed (%u bytes)", (unsigned)s_ww.arena_size);
        engine_deinit();
        return ESP_ERR_NO_MEM;
    }
    s_ww.var_arena = (uint8_t *)heap_caps_aligned_alloc(
        16, WW_VAR_ARENA_BYTES, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    if (s_ww.var_arena == NULL) {
        ESP_LOGE(TAG, "variable arena allocation failed (%u bytes)",
                 (unsigned)WW_VAR_ARENA_BYTES);
        engine_deinit();
        return ESP_ERR_NO_MEM;
    }

    return engine_start_interpreter(model);
}

/* ------------------------------------------------------------------------------------------
 * Scoring. Called once per 10 ms hop from echo_wakeword_feed(). Must stay allocation-free and
 * reasonably short: it runs on the caller's task (the AFE task), holding no locks but delaying
 * the audio path by one inference per hop.
 * ---------------------------------------------------------------------------------------- */

static float engine_score(const int16_t *window, size_t samples)
{
    if (!s_ww.ready) {
        return 0.0f;
    }
    if (window == NULL || samples < WW_FRONTEND_HOP_SAMPLES) {
        ESP_LOGW(TAG, "short window (%u samples), skipping", (unsigned)samples);
        return s_ww.last_score;
    }

    uint16_t feats[WW_MEL_BINS];
    if (!frontend_slice(window, samples, feats)) {
        return s_ww.last_score;      /* frontend warm-up: needs a full 30 ms window */
    }

    TfLiteTensor *in  = s_ww.interpreter->input(0);
    TfLiteTensor *out = s_ww.interpreter->output(0);

    /* Write this slice into the model input tensor at slot `slice_idx`, using the model's own
     * quantisation parameters. A streaming model consumes `stride` slices per Invoke(). The
     * frontend's uint16 channels are scaled by 1/25.6, exactly as pymicro-features does. */
    if (s_ww.slice_idx >= s_ww.stride) {
        s_ww.slice_idx = 0;          /* defensive; should never happen */
    }
    if (in->type == kTfLiteInt8) {
        const float scale = in->params.scale;
        const int   zp    = in->params.zero_point;
        int8_t     *dst   = in->data.int8 + (size_t)s_ww.slice_idx * WW_MEL_BINS;
        for (int m = 0; m < WW_MEL_BINS; m++) {
            const float v = (float)feats[m] * WW_FEATURE_SCALE;
            long q = lrintf(v / scale) + zp;
            if (q < -128) q = -128;
            if (q > 127)  q = 127;
            dst[m] = (int8_t)q;
        }
    } else {
        for (int m = 0; m < WW_MEL_BINS; m++) {
            in->data.f[(size_t)s_ww.slice_idx * WW_MEL_BINS + m] =
                (float)feats[m] * WW_FEATURE_SCALE;
        }
    }

    s_ww.slice_idx++;
    if (s_ww.slice_idx < s_ww.stride) {
        return s_ww.last_score;      /* not enough new audio for a full inference yet */
    }
    s_ww.slice_idx = 0;

    if (s_ww.interpreter->Invoke() != kTfLiteOk) {
        ESP_LOGE(TAG, "Invoke failed");
        return s_ww.last_score;
    }

    float score = 0.0f;
    switch (out->type) {
    case kTfLiteInt8:
        score = ((float)out->data.int8[0] - (float)out->params.zero_point) * out->params.scale;
        break;
    case kTfLiteUInt8:
        score = ((float)out->data.uint8[0] - (float)out->params.zero_point) * out->params.scale;
        break;
    case kTfLiteFloat32:
        score = out->data.f[0];
        break;
    default:
        ESP_LOGE(TAG, "unexpected output type %d", (int)out->type);
        return s_ww.last_score;
    }

    if (score < 0.0f) score = 0.0f;
    if (score > 1.0f) score = 1.0f;
    s_ww.last_score = score;
    return score;
}

/* ------------------------------------------------------------------------------------------
 * Teardown. Idempotent: safe to call from init failure paths and from echo_wakeword_deinit().
 * ---------------------------------------------------------------------------------------- */

static void engine_deinit(void)
{
    if (s_ww.interpreter != NULL) {
        s_ww.interpreter->~MicroInterpreter();
        s_ww.interpreter = NULL;
    }
    /* The resolver is trivially destructible (it only holds op pointers); dropping the
     * pointer is enough. The storage stays reserved for a future init(). */
    s_ww.resolver = NULL;

    release_buffers();

    if (s_ww.partition != NULL && s_ww.mmap_handle != 0) {
        esp_partition_munmap(s_ww.mmap_handle);
    }
    s_ww.partition   = NULL;
    s_ww.mmap_handle = 0;
    s_ww.model_data  = NULL;
    s_ww.model_len   = 0;

    s_ww.allocator     = NULL;
    s_ww.resource_vars = NULL;
    s_ww.stride        = 0;
    s_ww.slice_idx     = 0;
    s_ww.ready         = false;
    s_ww.last_score    = 0.0f;
}

/* ------------------------------------------------------------------------------------------
 * Engine export. The policy layer attaches this through echo_wakeword_attach_engine().
 * ---------------------------------------------------------------------------------------- */

extern "C" const echo_wakeword_engine_t echo_wakeword_tflite_engine = {
    engine_init,    /* esp_err_t (*)(float threshold)                        */
    engine_score,   /* float     (*)(const int16_t *window, size_t samples)  */
    engine_deinit,  /* void      (*)(void)                                   */
};

#endif /* CONFIG_ECHO_WAKEWORD_ENGINE_ENABLED */
