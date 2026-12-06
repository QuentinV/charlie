/*
 * LVGL renderer.
 *
 * Turns a parsed page into LVGL objects. The mapping is deliberately thin: the
 * bundle already describes a flex layout, so LVGL's own flex engine does the
 * positioning and the same page reflows onto both panels.
 *
 * Every call here runs on the UI task, inside the LVGL lock. The service hook
 * in echo_screen.cpp owns that guarantee.
 */

#include <stdio.h>
#include <string.h>

#include "esp_log.h"

#include "echo_ui.h"
#include "echo_screen_internal.h"

static const char *TAG = "es_render";

LV_FONT_DECLARE(echo_font_12);
LV_FONT_DECLARE(echo_font_16);
LV_FONT_DECLARE(echo_font_20);
LV_FONT_DECLARE(echo_font_28);
LV_FONT_DECLARE(echo_font_40);
LV_FONT_DECLARE(echo_font_56);

/*
 * Margin between the page content and the panel edge, px. A page root that
 * declares no padding of its own gets it; see es_render_page().
 */
#define ES_PAGE_PAD_PX 5

/* Tap reach: a bound widget's click box grows by this much on every side, so a
 * tap that lands in the page padding or a few pixels off the edge still lands on
 * the widget (the finger scatters ~1.24 px per raw touch count on this panel). */
#define ES_EXT_CLICK_PX 8

/* --------------------------------------------------------------- helpers */

static const lv_font_t *font_for(uint8_t size)
{
    switch (size) {
    case 12: return &echo_font_12;
    case 16: return &echo_font_16;
    case 20: return &echo_font_20;
    case 28: return &echo_font_28;
    case 40: return &echo_font_40;
    case 56: return &echo_font_56;
    default: return &echo_font_20;
    }
}

static lv_color_t color_of(const es_paint_t *p, lv_color_t fallback)
{
    if (!p->set) {
        return fallback;
    }
    return lv_color_make(p->r, p->g, p->b);
}

/* Theme paints are stored as es_paint_t; LVGL wants an lv_color_t. */
static lv_color_t paint_color(const es_paint_t *p, lv_color_t fallback)
{
    return p->set ? lv_color_make(p->r, p->g, p->b) : fallback;
}

static lv_opa_t opa_of(const es_paint_t *p)
{
    return p->set ? (lv_opa_t)p->a : LV_OPA_COVER;
}

static void apply_size(lv_obj_t *obj, const es_style_t *s)
{
    if (s->w_pct) {
        lv_obj_set_width(obj, lv_pct(s->w_pct));
    } else if (s->w >= 0) {
        lv_obj_set_width(obj, s->w);
    } else {
        /*
         * The bundle said "content" (or said nothing). Not touching the property
         * would leave LVGL's class default, and for a plain lv_obj that is
         * LV_DPI_DEF: 130 px. Every container and button then became a 130x130
         * box that clipped anything wider — a 28 px button label is ~250 px. The
         * contract (docs/P1_SCREEN_DOCS.md) and es_style_t's own comment mean
         * content here, so say it explicitly.
         */
        lv_obj_set_width(obj, LV_SIZE_CONTENT);
    }
    if (s->h_pct) {
        lv_obj_set_height(obj, lv_pct(s->h_pct));
    } else if (s->h >= 0) {
        lv_obj_set_height(obj, s->h);
    } else {
        lv_obj_set_height(obj, LV_SIZE_CONTENT);
    }
}

static void apply_style(lv_obj_t *obj, const es_style_t *s, es_bundle_t *b)
{
    if (s->bg.set) {
        lv_obj_set_style_bg_color(obj, color_of(&s->bg, lv_color_white()), 0);
        lv_obj_set_style_bg_opa(obj, opa_of(&s->bg), 0);
    } else {
        lv_obj_set_style_bg_opa(obj, LV_OPA_TRANSP, 0);
    }
    if (s->radius) {
        lv_obj_set_style_radius(obj, s->radius, 0);
    }
    if (s->border_w) {
        lv_obj_set_style_border_width(obj, s->border_w, 0);
        lv_obj_set_style_border_color(obj,
                                      color_of(&s->border_color,
                                               paint_color(&b->theme_muted, lv_color_hex(0x93A0B0))),
                                      0);
    }
    if (s->pad || s->pad_x || s->pad_y) {
        int16_t pad = s->pad;
        int16_t pad_x = s->pad_x ? s->pad_x : pad;
        int16_t pad_y = s->pad_y ? s->pad_y : pad;
        lv_obj_set_style_pad_hor(obj, pad_x, 0);
        lv_obj_set_style_pad_ver(obj, pad_y, 0);
    }
    if (s->opacity && s->opacity < 255) {
        lv_obj_set_style_opa(obj, (lv_opa_t)s->opacity, 0);
    }
    apply_size(obj, s);
}

static void apply_flex(lv_obj_t *obj, const es_style_t *s)
{
    const bool row = s->flex == ES_FLEX_ROW;
    if (row) {
        lv_obj_set_flex_flow(obj, LV_FLEX_FLOW_ROW);
    } else if (s->flex == ES_FLEX_COLUMN) {
        lv_obj_set_flex_flow(obj, LV_FLEX_FLOW_COLUMN);
    } else {
        return;
    }

    /*
     * `data-align` is horizontal (left/centre/right) and `data-valign` vertical
     * (top/middle/bottom) — the axes the bundle author writes against — while
     * lv_obj_set_flex_align() wants the flow's main and cross axis, which swap
     * over between a row and a column. Mapping `align` onto the main axis meant
     * a column centred its children vertically when the bundle asked for
     * horizontal, and pushed them to the bottom when it asked for right.
     */
    lv_flex_align_t horizontal = LV_FLEX_ALIGN_START;
    if (s->align == ES_ALIGN_CENTER) {
        horizontal = LV_FLEX_ALIGN_CENTER;
    } else if (s->align == ES_ALIGN_RIGHT) {
        horizontal = LV_FLEX_ALIGN_END;
    }

    lv_flex_align_t vertical = LV_FLEX_ALIGN_START;
    if (s->valign == ES_VALIGN_MIDDLE) {
        vertical = LV_FLEX_ALIGN_CENTER;
    } else if (s->valign == ES_VALIGN_BOTTOM) {
        vertical = LV_FLEX_ALIGN_END;
    }

    lv_obj_set_flex_align(obj, row ? horizontal : vertical,
                          row ? vertical : horizontal, LV_FLEX_ALIGN_START);
    if (s->gap) {
        if (s->flex == ES_FLEX_ROW) {
            lv_obj_set_style_pad_column(obj, s->gap, 0);
        } else {
            lv_obj_set_style_pad_row(obj, s->gap, 0);
        }
    }
}

static void apply_text_style(lv_obj_t *obj, const es_style_t *s, es_bundle_t *b)
{
    lv_obj_set_style_text_font(obj, font_for(s->font_size), 0);
    lv_obj_set_style_text_color(obj, color_of(&s->color, paint_color(&b->theme_text, lv_color_white())), 0);
    if (s->align == ES_ALIGN_CENTER) {
        lv_obj_set_style_text_align(obj, LV_TEXT_ALIGN_CENTER, 0);
    } else if (s->align == ES_ALIGN_RIGHT) {
        lv_obj_set_style_text_align(obj, LV_TEXT_ALIGN_RIGHT, 0);
    }
}

/* ------------------------------------------------------------ event bridge */

/* The panel a rendered widget belongs to, stashed in the LVGL user data. */
typedef struct {
    echo_screen_t panel;
    es_node_t    *node;
} es_widget_ctx_t;

/*
 * The event context is owned by the widget, not by the node: a page that
 * targets both panels is built once per panel, so each build allocates its own.
 * LVGL sends LV_EVENT_DELETE when the widget goes away (deleting a screen
 * deletes its whole tree), which is where the context is released. Without this
 * every bundle swap leaks one context per bound widget.
 */
static void widget_ctx_deleted(lv_event_t *e)
{
    free(lv_event_get_user_data(e));
}

/** Actions in a chain, for the tap log line. */
static uint16_t action_count(const es_action_t *first)
{
    uint16_t count = 0;
    for (const es_action_t *a = first; a != NULL; a = a->next) {
        count++;
    }
    return count;
}

static void widget_event_cb(lv_event_t *e)
{
    lv_event_code_t  code = lv_event_get_code(e);
    es_widget_ctx_t *ctx = (es_widget_ctx_t *)lv_event_get_user_data(e);
    if (ctx == NULL || ctx->node == NULL) {
        return;
    }
    const char *id = ctx->node->id != NULL ? ctx->node->id : "?";

    if (code == LV_EVENT_PRESSED || code == LV_EVENT_RELEASED) {
        /*
         * A press that never becomes a tap leaves "press" and "release" but no
         * "tap": LVGL sends LV_EVENT_RELEASED whatever happens, while
         * LV_EVENT_CLICKED is only sent when no scroll object took the press
         * (lv_indev.c). That is the difference between a touch that never
         * arrived and a tap swallowed by a scroll sink. LOGI, not LOGD: at the
         * default log level a swallowed tap used to leave no line at all, which
         * made exactly this distinction impossible to make on the device.
         */
        ESP_LOGI(TAG, "%s on widget \"%s\"", code == LV_EVENT_PRESSED ? "press" : "release", id);
        return;
    }

    es_event_t ev;
    if (code == LV_EVENT_CLICKED) {
        ev = ES_EV_TAP;
    } else if (code == LV_EVENT_LONG_PRESSED) {
        ev = ES_EV_LONG_PRESS;
    } else {
        return;
    }
    if (ctx->node->on[ev].first != NULL) {
        ESP_LOGI(TAG, "%s on widget \"%s\" (%u actions)", ev == ES_EV_TAP ? "tap" : "long press", id,
                 (unsigned)action_count(ctx->node->on[ev].first));
        es_actions_post(ctx->node->on[ev].first, ctx->panel, NULL);
    }
}

/**
 * Runs on the page screen itself, i.e. only when a tap hit no widget at all.
 * Without it such a tap leaves no line anywhere in the log, which is how "the
 * button does not react" and "the touch never arrived" stayed impossible to
 * tell apart on the device.
 */
static void page_event_cb(lv_event_t *e)
{
    (void)e;
    lv_point_t p = { 0, 0 };
    lv_indev_t *indev = lv_indev_active();
    if (indev != NULL) {
        lv_indev_get_point(indev, &p);
    }
    ESP_LOGW(TAG, "tap on page background at (%d,%d): no widget under the finger",
             (int)p.x, (int)p.y);
}

static void render_children(lv_obj_t *parent, es_node_t *first, es_bundle_t *b,
                            echo_screen_t panel);

static lv_obj_t *render_node(es_node_t *node, lv_obj_t *parent, es_bundle_t *b,
                             echo_screen_t panel)
{
    lv_obj_t *obj = NULL;
    /* Which panel copy is being built: 0 main, 1 aux (see es_node_t::obj). */
    const uint8_t slot = panel == ECHO_SCREEN_AUX ? 1 : 0;

    switch (node->type) {
    case ES_NODE_SCREEN:
    case ES_NODE_ROW:
    case ES_NODE_COL:
    case ES_NODE_SCROLL:
    case ES_NODE_LIST: {
        obj = lv_obj_create(parent);
        lv_obj_remove_style_all(obj);
        lv_obj_set_layout(obj, LV_LAYOUT_FLEX);
        apply_style(obj, &node->style, b);
        apply_flex(obj, &node->style);
        if (node->type == ES_NODE_SCROLL || node->type == ES_NODE_LIST) {
            lv_obj_set_scroll_dir(obj, node->style.scroll_dir == ES_SCROLL_HORIZONTAL
                                           ? LV_DIR_HOR
                                           : LV_DIR_VER);
        }
        render_children(obj, node->first_child, b, panel);
        break;
    }
    case ES_NODE_TEXT: {
        obj = lv_label_create(parent);
        char text[512];
        es_bind_render(node->segments, node->segment_count, text, sizeof(text));
        lv_label_set_text(obj, text);
        apply_text_style(obj, &node->style, b);
        apply_size(obj, &node->style);
        break;
    }
    case ES_NODE_BUTTON: {
        obj = lv_obj_create(parent);
        lv_obj_remove_style_all(obj);
        lv_obj_set_layout(obj, LV_LAYOUT_FLEX);
        lv_obj_set_flex_flow(obj, LV_FLEX_FLOW_ROW);
        lv_obj_set_flex_align(obj, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER,
                              LV_FLEX_ALIGN_CENTER);
        apply_style(obj, &node->style, b);
        if (!node->style.bg.set) {
            lv_obj_set_style_bg_color(obj, color_of(&b->theme_surface, lv_color_hex(0x1A212A)), 0);
            lv_obj_set_style_bg_opa(obj, LV_OPA_COVER, 0);
            lv_obj_set_style_radius(obj, b->theme_radius, 0);
        }
        lv_obj_add_flag(obj, LV_OBJ_FLAG_CLICKABLE);
        lv_obj_t *label = lv_label_create(obj);
        char text[256];
        es_bind_render(node->segments, node->segment_count, text, sizeof(text));
        lv_label_set_text(label, text);
        apply_text_style(label, &node->style, b);
        node->text_obj[slot] = label;
        break;
    }
    case ES_NODE_IMAGE: {
        /* Phase 4: real image loading. A labelled placeholder keeps the layout
         * stable so pages authored with images still render. */
        obj = lv_obj_create(parent);
        lv_obj_remove_style_all(obj);
        apply_style(obj, &node->style, b);
        if (!node->style.bg.set) {
            lv_obj_set_style_bg_color(obj, color_of(&b->theme_surface, lv_color_hex(0x1A212A)), 0);
            lv_obj_set_style_bg_opa(obj, LV_OPA_COVER, 0);
        }
        lv_obj_t *label = lv_label_create(obj);
        lv_label_set_text(label, node->src ? node->src : "image");
        apply_text_style(label, &node->style, b);
        break;
    }
    case ES_NODE_DIVIDER: {
        obj = lv_obj_create(parent);
        lv_obj_remove_style_all(obj);
        lv_obj_set_height(obj, 1);
        lv_obj_set_width(obj, lv_pct(100));
        lv_obj_set_style_bg_color(obj, color_of(&b->theme_muted, lv_color_hex(0x93A0B0)), 0);
        lv_obj_set_style_bg_opa(obj, LV_OPA_40, 0);
        break;
    }
    case ES_NODE_BAR: {
        obj = lv_bar_create(parent);
        lv_bar_set_range(obj, 0, 100);
        char value[32];
        es_bind_render(node->value_segments, node->value_segment_count, value, sizeof(value));
        lv_bar_set_value(obj, atoi(value), LV_ANIM_OFF);
        apply_style(obj, &node->style, b);
        if (node->style.w < 0 && node->style.w_pct == 0) {
            /*
             * "Content" is meaningless for a bar — it has no children, so
             * apply_size()'s LV_SIZE_CONTENT would make it zero-width. Spanning
             * the parent is the useful default; `data-w` overrides it.
             */
            lv_obj_set_width(obj, lv_pct(100));
        }
        break;
    }
    case ES_NODE_TOGGLE: {
        obj = lv_obj_create(parent);
        lv_obj_remove_style_all(obj);
        lv_obj_set_layout(obj, LV_LAYOUT_FLEX);
        lv_obj_set_flex_flow(obj, LV_FLEX_FLOW_ROW);
        lv_obj_set_flex_align(obj, LV_FLEX_ALIGN_SPACE_BETWEEN, LV_FLEX_ALIGN_CENTER,
                              LV_FLEX_ALIGN_CENTER);
        apply_style(obj, &node->style, b);
        lv_obj_t *label = lv_label_create(obj);
        char text[128];
        es_bind_render(node->segments, node->segment_count, text, sizeof(text));
        lv_label_set_text(label, text);
        apply_text_style(label, &node->style, b);
        /* Kept like the button's label: without it a bound toggle label would
         * be "refreshed" by writing a label text into the toggle container. */
        node->text_obj[slot] = label;
        lv_obj_t *sw = lv_switch_create(obj);
        lv_obj_add_flag(sw, LV_OBJ_FLAG_CLICKABLE);
        /* A child object is scrollable by default too: it must not become the
         * scroll sink of a tap that drifts (see the flag clearing below). */
        lv_obj_clear_flag(sw, LV_OBJ_FLAG_SCROLLABLE);
        break;
    }
    default:
        ESP_LOGW(TAG, "unhandled widget type %u", node->type);
        return NULL;
    }

    if (obj == NULL) {
        return NULL;
    }

    /*
     * Every node is a flex item of its parent: `data-grow` shares the parent's
     * main axis with its siblings (a row splits its width, a column its height).
     * Set here rather than in apply_style(): a label applies its style through
     * apply_text_style() and a button builds its own flow, so only the container
     * builders ever reach apply_style().
     */
    lv_obj_set_style_flex_grow(obj, node->style.grow ? 1 : 0, 0);

    if (node->flags & ES_NODE_FLAG_HIDDEN) {
        lv_obj_add_flag(obj, LV_OBJ_FLAG_HIDDEN);
    }
    if (node->flags & ES_NODE_FLAG_DISABLED) {
        lv_obj_clear_flag(obj, LV_OBJ_FLAG_CLICKABLE);
        lv_obj_set_style_opa(obj, LV_OPA_50, 0);
    }

    /*
     * Every object lv_obj_create()/lv_label_create() returns is scrollable by
     * default (lv_obj_constructor sets obj->scrollable = 1), and LVGL turns a
     * press that drifts past CONFIG_LV_INDEV_DEF_SCROLL_LIMIT into a scroll. On
     * release it only sends LV_EVENT_CLICKED when nothing scrolled
     * (lv_indev.c: "if(scroll_obj == NULL)"), so a tap that moved a few pixels
     * inside one of those containers was silently lost. Only the nodes the
     * bundle marks as scroll surfaces may be scroll sinks.
     */
    if (node->type != ES_NODE_LIST && node->type != ES_NODE_SCROLL) {
        lv_obj_clear_flag(obj, LV_OBJ_FLAG_SCROLLABLE);
    }

    /*
     * lv_obj_constructor() sets obj->clickable = 1 as well, so every plain
     * container answers the taps that land on it with nothing at all: the indev
     * search finds it, no callback is attached, the event ends there, and the
     * page never hears about it. That is how the old minuteur page's ~700 px
     * data-grow spacer ate a tap on the Retour button: the touch was 220 px off,
     * the spacer was under the finger, and the log stayed empty.
     *
     * Only widgets that are interactive by type (button, toggle) or by binding
     * (tap/long press, re-added just below) may be click sinks; the pure layout
     * furniture - rows, columns, labels, images, rules, bars - must let the
     * press through to the screen, where page_event_cb() logs it. Scroll and
     * list surfaces keep the flag: they are the scroll sinks, and lv_indev
     * only reaches them through an object its hit test accepts
     * (lv_obj_pos.c: lv_obj_hit_test() returns false for a non-clickable one).
     */
    switch (node->type) {
    case ES_NODE_ROW:
    case ES_NODE_COL:
    case ES_NODE_TEXT:
    case ES_NODE_IMAGE:
    case ES_NODE_DIVIDER:
    case ES_NODE_BAR:
        if (node->on[ES_EV_TAP].first == NULL && node->on[ES_EV_LONG_PRESS].first == NULL) {
            lv_obj_clear_flag(obj, LV_OBJ_FLAG_CLICKABLE);
        }
        break;
    default:
        break;
    }

    /* Attach the event bridge when the node binds tap or long press. */
    if (node->on[ES_EV_TAP].first != NULL || node->on[ES_EV_LONG_PRESS].first != NULL) {
        es_widget_ctx_t *ctx = (es_widget_ctx_t *)calloc(1, sizeof(*ctx));
        if (ctx != NULL) {
            ctx->panel = panel;
            ctx->node = node;
            lv_obj_add_flag(obj, LV_OBJ_FLAG_CLICKABLE);
            /* Keep the press on this widget if the finger slides: without it
             * LVGL re-searches under the moving point, sends LV_EVENT_PRESS_LOST
             * to this widget, and the release then clicks nothing. */
            lv_obj_add_flag(obj, LV_OBJ_FLAG_PRESS_LOCK);
            /* A tap a few pixels off the box - page padding, finger scatter -
             * must still reach the widget. */
            lv_obj_set_ext_click_area(obj, ES_EXT_CLICK_PX);
            lv_obj_add_event_cb(obj, widget_event_cb, LV_EVENT_CLICKED, ctx);
            lv_obj_add_event_cb(obj, widget_event_cb, LV_EVENT_LONG_PRESSED, ctx);
            /* A press is logged so a tap that never arrives leaves a trace. */
            lv_obj_add_event_cb(obj, widget_event_cb, LV_EVENT_PRESSED, ctx);
            lv_obj_add_event_cb(obj, widget_event_cb, LV_EVENT_RELEASED, ctx);
            /* es_render_page_free() deletes the tree without walking the nodes
             * again, so the context must die with its widget. */
            lv_obj_add_event_cb(obj, widget_ctx_deleted, LV_EVENT_DELETE, ctx);
        }
    }

    node->obj[slot] = obj;
    return obj;
}

static void render_children(lv_obj_t *parent, es_node_t *first, es_bundle_t *b,
                            echo_screen_t panel)
{
    for (es_node_t *n = first; n != NULL; n = n->next_sibling) {
        render_node(n, parent, b, panel);
    }
}

/* --------------------------------------------------------------- page build */

esp_err_t es_render_page(es_page_t *page, lv_display_t *disp)
{
    if (page == NULL || page->root == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    /* Which panel slot does this build belong to? */
    uint8_t slot = (disp != NULL && disp == echo_ui_display(ECHO_SCREEN_AUX)) ? 1 : 0;
    if (page->built[slot]) {
        return ESP_OK;
    }
    es_bundle_t *b = es_bundle();
    if (b == NULL) {
        return ESP_ERR_INVALID_STATE;
    }
    if (disp != NULL) {
        lv_display_set_default(disp);
    }

    /* The root node *is* the screen: its style configures the screen itself and
     * its children become the widgets. */
    lv_obj_t *scr = lv_obj_create(NULL);
    if (scr == NULL) {
        return ESP_ERR_NO_MEM;
    }
    lv_obj_remove_style_all(scr);
    lv_obj_set_layout(scr, LV_LAYOUT_FLEX);
    apply_style(scr, &page->root->style, b);
    apply_flex(scr, &page->root->style);

    /*
     * The screen is scrollable by default and is the outermost scroll sink: a
     * press on it that drifts past the scroll limit becomes a drag, and LVGL
     * then sends LV_EVENT_CLICKED to nobody (lv_indev.c: "if(scroll_obj ==
     * NULL)"). render_node() already does this for every child node; a page
     * whose root does not ask to scroll is a fixed surface too.
     */
    if (page->root->type != ES_NODE_LIST && page->root->type != ES_NODE_SCROLL) {
        lv_obj_clear_flag(scr, LV_OBJ_FLAG_SCROLLABLE);
    }
    /* Last resort for the log: a tap that hit no widget at all still says so. */
    lv_obj_add_event_cb(scr, page_event_cb, LV_EVENT_CLICKED, NULL);

    /*
     * A page root usually declares no size, and apply_style() now turns "no
     * size" into LV_SIZE_CONTENT for the widgets it builds. A screen is sized by
     * its display instead.
     */
    lv_display_t *scr_disp = lv_display_get_default();
    if (scr_disp != NULL) {
        lv_obj_set_size(scr, lv_display_get_horizontal_resolution(scr_disp),
                        lv_display_get_vertical_resolution(scr_disp));
    }

    /*
     * A page root that declares no padding at all put its first label flush
     * against the glass (the clock row on the 10.1", "Recette en cours" on
     * both). Give such a root a small default margin; a bundle that declares
     * pad/padX/padY keeps its own, apply_style() already applied it. Both
     * panels are built through here, so the margin lands on the 10.1" and the
     * 3.5" alike.
     */
    if (page->root->style.pad == 0 && page->root->style.pad_x == 0 &&
        page->root->style.pad_y == 0) {
        lv_obj_set_style_pad_all(scr, ES_PAGE_PAD_PX, 0);
    }

    /*
     * The 10.1" header (echo_screen_header.cpp) is drawn on the display's top
     * layer, not in this tree, so it would cover the first row of every page.
     * Push the page down by the band's height; the 3.5" panel has no header.
     */
    const int32_t header_px = slot ? 0 : es_header_reserve_px();
    if (header_px > 0) {
        lv_obj_set_style_pad_top(scr, lv_obj_get_style_pad_top(scr, LV_PART_MAIN) + header_px, 0);
    }

    if (!page->root->style.bg.set) {
        lv_obj_set_style_bg_color(scr, color_of(&b->theme_bg, lv_color_hex(0x0E1216)), 0);
        lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);
    }

    /*
     * The screen is an ancestor of every widget on the page, and LVGL makes
     * every object scrollable (lv_obj_constructor: `obj->scrollable = 1`). A
     * scrollable ancestor that can scroll on the drag axis becomes the pointer's
     * scroll object, and lv_indev.c only sends LV_EVENT_CLICKED when no scroll
     * object was engaged — so every press that drifted past
     * CONFIG_LV_INDEV_DEF_SCROLL_LIMIT was swallowed, with nothing on screen to
     * show for it (a page that fits the display has nothing to scroll). The
     * nodes get the flag cleared in render_node(); the root screen is built here
     * and was missed. A page that really wants to scroll declares `data-scroll`
     * and keeps the flag.
     */
    if (page->root->style.scroll_dir == ES_SCROLL_NONE) {
        lv_obj_clear_flag(scr, LV_OBJ_FLAG_SCROLLABLE);
    }

    /* Determine which panel this build belongs to from the display pointer. */
    echo_screen_t panel = slot ? ECHO_SCREEN_AUX : ECHO_SCREEN_MAIN;
    render_children(scr, page->root->first_child, b, panel);

    page->screen[slot] = scr;
    page->built[slot] = true;
    return ESP_OK;
}

void es_render_page_free(es_page_t *page)
{
    if (page == NULL) {
        return;
    }
    for (uint8_t slot = 0; slot < 2; slot++) {
        if (page->screen[slot] != NULL) {
            lv_obj_delete(page->screen[slot]);
            page->screen[slot] = NULL;
        }
        page->built[slot] = false;
    }
}

/* ------------------------------------------------------------- var refresh */

/* Does this template reference @p path? A NULL path asks for "any variable". */
static bool segments_reference(const es_segment_t *segments, uint16_t count, const char *path)
{
    for (uint16_t i = 0; i < count; i++) {
        if (segments[i].path == NULL) {
            continue;
        }
        if (path == NULL || strcmp(segments[i].path, path) == 0) {
            return true;
        }
    }
    return false;
}

/*
 * Re-render one node's text/value binding into the widgets of panel @p slot,
 * returning true when it changed. @p path selects one variable; NULL means
 * "every binding of this node", which is what a page refresh does when the page
 * becomes the visible one.
 */
static bool refresh_node(es_node_t *node, uint8_t slot, const char *path)
{
    bool changed = false;

    /* Text template. */
    if (node->segments != NULL && node->segment_count > 0 &&
        segments_reference(node->segments, node->segment_count, path)) {
        char text[512];
        es_bind_render(node->segments, node->segment_count, text, sizeof(text));
        /* Only a text node has its label as the node object itself; a button or
         * toggle keeps the label in text_obj (writing a label text into a
         * container would corrupt it). */
        lv_obj_t *target = node->text_obj[slot] != NULL
                               ? node->text_obj[slot]
                               : (node->type == ES_NODE_TEXT ? node->obj[slot] : NULL);
        if (target != NULL) {
            lv_label_set_text(target, text);
            changed = true;
        }
    }

    /* Value template (bar/toggle). */
    if (node->value_segments != NULL && node->value_segment_count > 0 &&
        segments_reference(node->value_segments, node->value_segment_count, path) &&
        node->obj[slot] != NULL && node->type == ES_NODE_BAR) {
        char value[32];
        es_bind_render(node->value_segments, node->value_segment_count, value, sizeof(value));
        lv_bar_set_value(node->obj[slot], atoi(value), LV_ANIM_OFF);
        changed = true;
    }

    for (es_node_t *c = node->first_child; c != NULL; c = c->next_sibling) {
        if (refresh_node(c, slot, path)) {
            changed = true;
        }
    }
    return changed;
}

void es_render_refresh_page(es_page_t *page, uint8_t slot, const char *path)
{
    if (page == NULL || page->root == NULL || slot > 1 || !page->built[slot]) {
        return;
    }
    refresh_node(page->root, slot, path);
}

/*
 * Apply one variable to the panels.
 *
 * Only the page each panel is showing is walked. Pages stay built once visited,
 * so walking every built page meant up to 32 pages x 256 nodes on the UI task
 * per changed variable, for labels nobody could see; a page that appears later
 * is corrected by es_render_refresh_page() from show_page().
 */
void es_render_refresh_var(const char *path)
{
    static const echo_screen_t PANELS[2] = {ECHO_SCREEN_MAIN, ECHO_SCREEN_AUX};
    es_bundle_t *b = es_bundle();
    if (b == NULL || path == NULL) {
        return;
    }
    for (uint8_t slot = 0; slot < 2; slot++) {
        const uint8_t idx = es_actions_current(PANELS[slot]);
        if (idx == 0xFF || idx >= b->page_count) {
            continue;
        }
        es_render_refresh_page(&b->pages[idx], slot, path);
    }
}
