# Echo-Cook P1 — screen bundles (`ui.bundle/1`)

This document is the contract between Charlie (the brain) and the ESP32-P4
firmware for the pull-based UI. It covers the wire format, the device-side
behaviour, the limits the firmware enforces and the HTTP endpoints involved.

The companion documents are:

* `docs/P0_INFRASTRUCTURE.md` — the hardware, LVGL plumbing and boot sequence.
* `docs/ui-bundle.schema.json` — the JSON Schema generated from the Charlie Zod
  source (`charlie/nodejs-apis/src/echo/ui/schema.ts`).
* `docs/ui-bundle.example.json` — a complete, valid bundle.
* `components/echo_screen/include/echo_screen_schema.h` — the same enums and
  limits, mirrored for the C++ parser.

## 1. Why pull, and why JSON

The device renders its own UI. Charlie never pushes pixels and never opens a
connection to the panels: it publishes a versioned JSON document (the *bundle*),
and the device polls a tiny revision document, downloads the bundle when the
hash changed, and renders it with LVGL.

This keeps the device in charge of its own frame rate, makes the UI survive a
Wi-Fi drop (the last bundle is cached in SPIFFS), and lets one page serve both
panels because the layout is described as flex containers rather than fixed
coordinates. The 10.1" DSI panel (800×1280) and the 3.5" SPI panel (320×480, its
native portrait orientation) reflow the same tree.

HTML is only an *authoring* format. Charlie compiles it to the bundle with
`cheerio` (`src/echo/ui/render.ts`); the device never parses HTML and never runs
JavaScript. Actions are interpreted on the device, so a tap costs no network
round trip. Only `call` actions reach Charlie.

## 2. Transport

All exchanges are plain HTTP against the Charlie API (default port 9300, the
`echo_ha` server IP). The device identifies itself with the `X-Echo-Mac` header;
v1 has no shared secret. Charlie mounts **every** REST route under `/api`
(`defaultApiPath` in `src/swagger.ts`), so the device paths below all start with
`/api/` — omitting it makes every poll a 404 and leaves the panels on the
"waiting for UI" message.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/echo/:id/ui/rev` | Cheap poll: `{ rev, hash, pages }`. |
| `GET` | `/api/echo/:id/ui` | The bundle. `ETag` = bundle hash; `304` when unchanged. |
| `POST` | `/api/echo/:id/ui/vars` | Batch-resolve `external.*` variables: `{ paths: […] }`. |
| `POST` | `/api/echo/:id/ui/actions` | A `call` action: `{ action, params }`. |
| `PUT` | `/api/echo/:id/ui` | Publish a bundle (JSON). |
| `PUT` | `/api/echo/:id/ui/html` | Publish from HTML (compiled on Charlie). |

The four device-facing rows are in the auth allowlist (`src/auth/middleware.ts`):
the firmware cannot carry a token, the same reason the OTA download is public.
They are the only methods exempt — publishing a bundle stays authenticated.

`:id` is the device id (the MAC without separators). The revision document is
deliberately tiny so the device can poll it every 30 s without cost; the bundle
itself is only downloaded when `hash` differs from the cached copy.

### WebSocket is not used for bundles

The Home Assistant WebSocket channel caps frames at 1024 bytes
(`echo_ha.cpp`). A bundle is 10–200 KB, so it travels over HTTP. The WebSocket
stays for commands and status only.

## 3. Bundle envelope

```json
{
  "schema": 1,
  "rev": 42,
  "hash": "<sha256 of the document without hash>",
  "generatedAt": "2026-11-22T10:00:00.000Z",
  "defaults": { "main": "home", "aux": "status" },
  "theme": { "...": "..." },
  "vars": { "...": "..." },
  "pages": [ "...": "..." ]
}
```

* `schema` — always `1` for this contract.
* `rev` — monotonically increasing revision. The device uses it in logs and in
  the `ECHO_EVT_UI_BUNDLE_LOADED` event.
* `hash` — SHA-256 over the canonical JSON of the document without `hash`. It is
  the HTTP `ETag`, so an unchanged bundle is never re-downloaded.
* `defaults` — which page each panel shows after a bundle swap. `0xFF` is not
  valid here; omit a panel to leave it on the fallback message.
* `theme` — named paints resolved by the parser (`theme.bg`, `theme.surface`,
  `theme.text`, `theme.muted`, `theme.accent`, `theme.radius`).
* `vars` — declared variables (see §5).
* `pages` — the page list (see §4).

The device keeps the parsed cJSON tree in PSRAM for the lifetime of the bundle.
Every render structure points into that tree; nothing is copied. A page build is
therefore a pointer walk, and a variable update only touches the widgets bound
to that variable.

## 4. Pages and widgets

A page is one screen for one or both panels:

```json
{
  "id": "home",
  "targets": ["main", "aux"],
  "title": "Cuisine",
  "on": { "enter": [ { "do": "call", "action": "ui.enter", "params": { "page": "home" } } ] },
  "root": { "type": "screen", "children": [ "..." ] }
}
```

* `id` — `[a-z0-9_-]{1,32}`, unique within the bundle.
* `targets` — `main`, `aux`, or both. A page that targets both renders twice, once
  per panel; the flex layout reflows each time.
* `title` — optional, used by the device for logs and the `page` event.
* `on` — page-level events (`enter`, `leave`, `var`, `interval`, `gesture`).
* `root` — the widget tree. Its type is normally `screen`.

Widget types the device renders:

| Type | Behaviour |
| --- | --- |
| `screen` | Root container. Flex column by default. |
| `row` | Flex row container. |
| `col` | Flex column container. |
| `scroll` | Container with a scroll direction. |
| `text` | Label; its text is a template. |
| `button` | Clickable container with a label. |
| `image` | Image from `src` (SPIFFS path or URL). |
| `divider` | 1 px separator. |
| `bar` | Progress bar bound to a value. |
| `toggle` | On/off switch bound to a value. |
| `list` | Scrollable column list. |

> **`button` does not render children.** The compiler accepts them, the firmware
> ignores them (it creates the label and stops). A tappable card with a title and
> a subtitle is a `row`/`col` carrying `on.tap` — any widget with a tap binding
> is made clickable.

> **There is no repeater.** A `list` is a scroll column of the widgets written in
> the page; it does not iterate a variable. Anything list-shaped (recipes,
> ingredients, one step per screen) is baked into the bundle at publish time.

> **Text is capped.** A `text` renders into a 512-byte buffer and a `button`
> label into 256 bytes (`echo_screen_render.cpp`), so long recipe sentences are
> clipped by the author, and only Latin-1 glyphs exist in the fonts.

> **Sizing is explicit on purpose.** A widget with no `data-w` is sized to its
> **content** (the firmware applies `LV_SIZE_CONTENT`; LVGL's own default for a
> plain object would be a 130x130 box that clips every wider label). A `100%`
> child only resolves against a parent that has a definite size itself, so a
> wrapper that must span the panel says `data-w="100%"` — inside a content-sized
> wrapper the percentage collapses, which is how a 161 px clock ended up wrapped
> onto two lines before the aux pages set the width everywhere. `data-grow` is
> what shares space instead: a row splits its width, a column its height.

Unknown widget types are rejected by the parser (a typo is a hard error, not a
silently invisible widget).

Every widget accepts:

```json
{
  "type": "text",
  "id": "clock",
  "style": { "...": "..." },
  "text": "{{core.time.hhmm}}",
  "hidden": false,
  "disabled": false,
  "on": { "tap": [ "..." ] },
  "children": [ "..." ]
}
```

`id` is optional but required for `show`/`hide`/`enable`/`disable` actions and for
`if` conditions on a widget. It is `[A-Za-z0-9_.:-]{1,48}` and unique per page.

### Style

Styles are optional and sparse. An absent `w`/`h` means **content**; every other
absent key keeps the firmware's own default.

| Key | Meaning |
| --- | --- |
| `flex` | `row` or `column`. |
| `gap` | Gap between children, px (`0..200`). |
| `pad`, `padX`, `padY` | Padding, px (`0..200`). |
| `grow` | `0` or `1`: share the parent's main axis (a row's width, a column's height) with the siblings that grow too. |
| `w`, `h` | Pixels, a `"50%"`-style percentage, or `"content"` (also what an absent key means). A percentage needs a parent with a definite size. |
| `bg`, `color` | `#RRGGBB`, `#RRGGBBAA`, or a `theme.*` token. |
| `border` | `{ "w": 0..20, "color": <paint> }`. |
| `radius` | Corner radius, px (`0..200`) or a theme token. |
| `opacity` | `0..255`. |
| `size` | Font size: one of `12`, `16`, `20`, `28`, `40`, `56`. |
| `align` | `left`, `center`, `right`. |
| `valign` | `top`, `middle`, `bottom`. |
| `scrollDir` | `v`, `h`, `none`. |
| `precision` | Float formatting for `bar`/`text`, `0..4`. |

A page root (the screen itself) with no padding at all gets a 5 px margin
from the panel edge, so a label is never flush with the glass; declaring `pad`,
`padX` or `padY` on the root replaces that default.

A paint is either a literal colour or a theme token. The theme tokens are the
only indirection the device resolves at parse time; unknown tokens are an error.
That applies to `bg`, `color` and `border.color` — `radius` is parsed as a
**number**, so a `theme.radius` string there is silently read as 0.

### Text templates

Any `text`, `label` or `value` string may contain `{{path}}` references:

```json
{ "type": "text", "text": "Chambre {{external.devices.Chambre.temperature}} C" }
```

The device compiles the string into literal and variable segments at parse time
and re-renders only the segments whose variable changed. Unknown variables render
as the literal `{{path}}` so a missing value is visible, not blank.

## 5. Variables

Variables are declared in the bundle so the device knows how to resolve them:

```json
"vars": {
  "core.time.hhmm": { "kind": "local", "type": "string" },
  "core.sensors.temperature": { "kind": "local", "type": "float" },
  "external.devices.Chambre.state": { "kind": "remote", "ttl": 5000, "type": "string" }
}
```

* `kind: "local"` — `core.*`. The device owns the value. The owning component
  registers a getter at init (sensors, display, Wi-Fi); the store calls it when
  its TTL elapses. Nothing is polled over the network.
* `kind: "remote"` — `external.*`. Charlie resolves it. The device posts the due
  paths as **one JSON body** (`{ "paths": […] }`) and caches the answers for `ttl` ms.
  A body and not a `?p=…&p=…` query string: the request line is a single buffer,
  and a batch long enough to carry every declared variable does not fit it, so the
  tail used to be cut in silence — and every binding past the cut stayed
  `{{external.…}}` on the panel for the lifetime of the bundle. A path the answer
  lists as `missing` (not resolvable now) or `unsupported` (never) is **blanked**,
  never left unresolved, because the fallback of an unresolved binding is that
  literal name.
  A failed fetch marks every `external.*` value stale and retries on the next wake;
  the fetch loop never runs faster than `CONFIG_ECHO_SCREEN_REMOTE_VAR_REFRESH_MS`.

Path grammar: `^(core|external)(\.[A-Za-z0-9_-]+)+$`. A variable referenced by a
template, a `setVar`, a `toggleVar` or an `if` condition must be declared. The
HTML compiler declares the ones it finds automatically; when publishing JSON
directly, declare them yourself.

`type` is `string`, `int`, `float` or `bool`. It only affects how a float is
formatted for display (`precision`); every value is already text by the time it
reaches LVGL.

The getters the firmware registers itself (`echo_screen_vars.cpp`):

| Path | Value |
| --- | --- |
| `core.time.hhmm` | `11:42` |
| `core.time.hhmmss` | `11:42:07` |
| `core.time.date` | `samedi 30 novembre` |
| `core.net.online` | `1` / `0` |
| `core.sensors.temperature` | `21.4` |
| `core.sensors.humidity` | `48.2` |
| `core.display.main` | `800x1280` |
| `core.display.aux` | `320x480` |
| `core.charlie.status` | `Inactif`, `A l'ecoute`, `Un instant...`, `Reponse`, `Hors ligne` |
| `core.charlie.answer` | the last text Charlie pushed, cleared after `CONFIG_ECHO_SCREEN_HEADER_ANSWER_MS` (8 s) |

They are declared without a ttl: the UI task re-reads each one on every iteration
and refreshes a bound widget only when the text changed, so a clock ticks without
a publish. The three clock values are empty until SNTP has set the clock, so a
panel never reads `01:00` on a fresh boot.

The two `core.charlie.*` values are registered by the sticky header
(`echo_screen_header.cpp`, `CONFIG_ECHO_SCREEN_HEADER_ENABLED`): the status is
`echo_ha_is_connected()` combined with `echo_voice_state()`, the answer is the
server's `feedback` text (`ECHO_EVT_HA_TEXT`, screen 0). With the header compiled
out they do not exist, so a template that binds them renders the literal
`{{core.charlie.status}}` — bind them only against firmware that has the header.

### The 10.1-inch sticky header

The 10.1" panel carries a band that survives every page swap: the clock on the
left, a speaker-volume stepper just right of it, Charlie's state and a coloured
dot on the right, and the last answer in the middle. It is built on the display's
top layer
(`lv_display_get_layer_top()`), not inside a page, because `es_render_page()`
gives every page its own LVGL screen and pages are swapped with
`lv_screen_load()` — anything living on a page goes away with it.

| State | Word | Dot |
| --- | --- | --- |
| no WebSocket to Charlie | `Hors ligne` | red |
| connected, waiting for the wake word | `Inactif` | muted |
| recording / follow-up window open | `A l'ecoute` | accent |
| utterance sent, no reply yet | `Un instant...` | amber |
| the reply is playing | `Reponse` | accent |

The words are unaccented ASCII on purpose: the fonts carry Latin-1 and the bundle
compiler caps text at it, the same reason the aux pages say `Derniere etape`.

Behaviour worth knowing:

* **It hides itself.** The band is only shown while the active 10.1" screen is one
  of the bundle's own pages. The waiting message, `echo_status`, the OTA screen
  and the power overlay load screens of their own, and the band must not cover
  their top — nor should the 3.5" panel ever get one.
* **Its height is reserved.** `es_render_page()` adds
  `CONFIG_ECHO_SCREEN_HEADER_HEIGHT` (56 px) to the page's top padding, so a page
  root cannot start underneath the band. Page content is therefore 1224 px tall,
  not 1280.
* **It does not eat taps.** The band is not clickable, so a touch inside it goes
  to whatever sits below that point on the page (there is nothing there: the
  band's height is empty padding) — the two volume buttons are the only clickable
  widgets in the band. Each chip answers across the band's full height, so a tap
  on the band's top or bottom edge still counts.
* **The volume stepper changes the speaker live.** A `-` / value / `+` chip sits
  just right of the clock (48 px gap) and moves the speaker volume by
  `CONFIG_ECHO_SCREEN_HEADER_VOLUME_STEP` (5) per tap, clamped to 0-100. It calls
  `echo_audio_set_volume()`, which never blocks: the value is stored and applied
  on the codec's next I/O-lock hold (within one capture frame while idle, on the
  next chunk of a reply that is playing), so a tap cannot stall the UI behind a
  multi-second playback turn. The level is written to NVS
  (`CONFIG_ECHO_AUDIO_VOLUME_PERSIST`, namespace `echo_audio` key `spk_vol`) and
  survives a reboot; `CONFIG_ECHO_AUDIO_SPEAKER_VOLUME` (70) is the factory
  default used until a level has been stored. The whole control is compiled out
  with `CONFIG_ECHO_SCREEN_HEADER_VOLUME` (which needs `ECHO_AUDIO_ENABLED`).
* **The answer expires.** The server's `feedback` text is clipped to one line
  (56 characters, `...` when longer), whitespace runs collapsed, and cleared after
  `CONFIG_ECHO_SCREEN_HEADER_ANSWER_MS` (8 s). Text on the server's other
  `updateDisplays` screens is ignored.
* **Nothing here polls LVGL off-task.** The event handler only copies the text
  into a buffer under a `portMUX`; `es_header_tick()` runs on the UI task from the
  service hook and rewrites a label only when its composed text changed (the
  clock changes once a minute, the state once per turn).
* **"Un instant..." cannot hang.** `echo_voice_state()` reports
  `ECHO_VOICE_STATE_PROCESSING` only until
  `CONFIG_ECHO_VOICE_PROCESSING_MAX_MS` (20 s) after the utterance end, so a silent
  server leaves the band on `Inactif` instead of waiting for ever.

### How a refresh reaches the panel

A value written from another task (an HTTP answer, an action) only raises that
variable's `dirty` flag; `es_vars_tick()` drains the flags on the UI task, inside
the LVGL lock. **One flag per variable — not one pending path for the whole store —
is what lets a batch through**: `es_vars_set_remote()` runs once per value of a
`POST /ui/vars` answer, so a single slot kept only the last value of the batch and
left the other widgets on a stale string until their value happened to move again.
The tick then re-renders only what a panel is showing, and a page that comes back
on screen re-applies its own bindings (`show_page()`), so a value that moved while
its page was hidden is right the moment the page appears.

A `call` action invalidates every `external.*` value
(`es_vars_invalidate_remote()`) right before the fetch task is woken, so the state
that answers an action — the step that just advanced — lands in the same round
trip instead of after the variable's ttl.

## 6. Events and actions

Each widget and page may carry an event map. Each event holds an ordered list of
actions; the device runs them in order, synchronously, on the UI task.

| Event | Fires when |
| --- | --- |
| `tap` | The widget is tapped. |
| `longPress` | The widget is long-pressed. |
| `enter` | A page becomes visible. |
| `leave` | A page is left. |
| `interval` | Every `ms` while the page is visible. |
| `var` | A bound variable changes (optional `when` guard). |
| `gesture` | A named gesture fires: `swipeLeft`, `swipeRight`, `swipeUp`, `swipeDown`, `forward`, `backward`. |

```json
"on": {
  "tap": [ { "do": "navigate", "page": "recipes" } ],
  "var": { "path": "core.net.online", "when": { "path": "core.net.online", "op": "==", "value": false }, "actions": [ { "do": "show", "id": "offline" } ] },
  "interval": { "ms": 1000, "actions": [ { "do": "reload" } ] }
}
```

### Action verbs

| Verb | Fields | Effect |
| --- | --- | --- |
| `navigate` | `page` | Push a page on the panel's stack. |
| `back` | — | Pop the panel's stack. |
| `setVar` | `path`, `value` | Write a local variable. |
| `toggleVar` | `path` | Flip a boolean variable. |
| `show` / `hide` | `id` | Show or hide a widget on the current page. |
| `enable` / `disable` | `id` | Toggle a widget's interactivity. |
| `wait` | `ms` | Delay the rest of the chain. |
| `if` | `cond`, `then`, `else` | Conditional chain. |
| `call` | `action`, `params` | POST to Charlie. |
| `reload` | — | Ask the fetch task to poll now. |

Everything except `call` runs on the device. `call` is the only action that
touches the network, and it is fire-and-forget: the device does not wait for the
answer, and Charlie's reply is only a status.

Conditions are `{ "path": "…", "op": "==" | "!=" | ">" | "<" | ">=" | "<=" | "contains" | "exists", "value": … }`.

## 7. Device behaviour

### Fetch and cache

`echo_screen` runs one HTTP task. It polls `GET /api/echo/<id>/ui/rev` every 30 s
(or sooner when an action says `reload`), compares the returned `rev` with the one
it is rendering, and downloads `GET /api/echo/<id>/ui` only when it changed. The
bundle is written to SPIFFS in an A/B pair (`/storage/ui/bundle.json` and
`.prev`) so a failed update never leaves the device without a UI.

The task logs the URL it polls (`es_fetch: polling http://…`) once per boot and a
warning for any non-200 answer, so a wrong port, a wrong path or a 401 is visible
in the console instead of only producing the "waiting for UI" message.

On boot the cached bundle is parsed and rendered *before* Wi-Fi is up. Only when
there is no cache at all do both panels show the "Waiting for UI from Charlie"
message painted by `echo_ui`.

### Navigation

Each panel has its own page stack. `navigate` pushes, `back` pops. A horizontal
swipe does the same without a bound action:

* swipe left — next page for that panel;
* swipe right — previous page for that panel.

That is the device's whole gesture vocabulary for navigation. Everything else the
PAJ7620U2 reports (up/down, forward/backward, clockwise/counter-clockwise, wave)
is logged at debug level and ignored, and swipes up/down do not scroll either.
Forward/backward is the reason for the restriction: it fires whenever a hand
reaches towards the panel, so letting it step pages meant a reach for a button
changed the page under the finger instead.

The filter covers the built-in default only. A page that binds `on.gesture` still
receives *every* kind, because the parser maps all six keys (`swipeLeft`,
`swipeRight`, `swipeUp`, `swipeDown`, `forward`, `backward`) to the same action
list — do not bind `forward` / `backward` unless a page really wants the sensor's
reach signal.

### Which events actually run

The parser accepts `enter`, `leave`, `var` and `interval`, but the renderer only
executes **widget `tap` / `longPress`** and **page `gesture`** — the other event
sources are recorded and never fired. A template must therefore not depend on
"when this variable changes, show that widget": bind the text (`{{path}}`), which
does refresh, and put anything else behind a tap.

### Live variables and the fetch loop

The fetch task wakes for whichever comes first: the revision interval
(`CONFIG_ECHO_SCREEN_POLL_INTERVAL_S`, 30 s) or the earliest due `external.*`
ttl, floored by `CONFIG_ECHO_SCREEN_REMOTE_VAR_REFRESH_MS` (1 s). A page that
binds a variable with `ttl: 2000` therefore ticks every two seconds without
downloading anything.

### Publish notification

A new bundle is normally picked up on the next revision poll. To make a tap or a
spoken step change instant, Charlie sends a one-line WebSocket command when it
publishes:

```json
{ "c": "uiReload" }
```

`echo_ha` turns it into `ECHO_EVT_UI_RELOAD`, `echo_screen` wakes its fetch task
and the new revision is downloaded immediately. The command carries no data and
is safe to ignore (old firmware logs it as unknown).

### Rendering

A page is built once per panel and kept; switching pages only calls
`lv_screen_load()`. A variable update re-renders the segments bound to that
variable and nothing else. All LVGL calls happen on the UI task, inside the lock
that `echo_ui` owns; the service hook drains the request queue on every tick.

## 8. Limits

The parser enforces these; a bundle that exceeds one is rejected whole (the
device keeps rendering its previous revision).

| Limit | Value |
| --- | --- |
| Bundle size | 192 KB |
| Pages | 32 |
| Widget nesting depth | 8 |
| Widgets per page | 256 |
| Declared variables | 64 |
| Nested `if` actions | 4 |
| Template segments per string | 16 |

Memory: the parsed cJSON tree stays resident in PSRAM (~200–300 KB for a large
bundle) and the render tree holds pointers into it, so page builds copy no
strings. That has to be *enforced*, not assumed: with
`CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL=16384` a plain `malloc()` serves every
block under 16 KB from internal RAM first, and a 35 KB bundle is a tree of
~5000 nodes, each node plus its duplicated key a small block. The parser
therefore installs cJSON hooks that allocate from PSRAM
(`echo_json_prefer_psram()`), and every retained structure — `es_bundle_t`,
`es_page_t`, `es_node_t`, `es_action_t`, compiled segments — comes from
`echo_calloc_psram()` in `echo_heap.h`.

This is not only about running out of RAM, it is about *how* running out looks:
`fopen()` on the bundle cache takes a newlib lock from the internal heap, and
newlib calls `abort()` when `xQueueCreateMutex()` returns NULL ("if (!new_sem)
abort()" in `locks.c`). A tree that starved internal RAM used to panic the
device one line after the parser logged a successful bundle. `save_cache()`
now also skips the write when internal RAM has less than 8 KB in its largest
block, because a missing cache costs one re-download while a panic costs the
session.

LVGL is built with `CONFIG_LV_USE_STDLIB_MALLOC` (CLIB) so widget trees
allocate from PSRAM rather than a fixed pool.

## 9. Configuration

| Kconfig | Default | Meaning |
| --- | --- | --- |
| `CONFIG_ECHO_SCREEN_ENABLED` | `y` | Build the renderer. |
| `CONFIG_ECHO_SCREEN_HTTP_PORT` | `9300` | Charlie API port (the WebSocket bridge uses 9303). |
| `CONFIG_ECHO_SCREEN_POLL_INTERVAL_S` | `30` | Revision poll interval, seconds. |
| `CONFIG_ECHO_SCREEN_REMOTE_VAR_REFRESH_MS` | `1000` | Floor between two `external.*` batches. |
| `CONFIG_ECHO_SCREEN_BUNDLE_PATH` | `/storage/ui/bundle.json` | Cached bundle path (a `.prev` copy sits next to it). |
| `CONFIG_ECHO_SCREEN_HEADER_ENABLED` | `y` | Sticky header on the 10.1" panel (clock, state, last answer). |
| `CONFIG_ECHO_SCREEN_HEADER_HEIGHT` | `56` | Height of that band, px; reserved as top padding on every page. |
| `CONFIG_ECHO_SCREEN_HEADER_ANSWER_MS` | `8000` | How long a server answer stays in the band. |
| `CONFIG_ECHO_SCREEN_HEADER_VOLUME` | `y` | Volume stepper in the band (needs `ECHO_AUDIO_ENABLED`). |
| `CONFIG_ECHO_SCREEN_HEADER_VOLUME_STEP` | `5` | Volume change per tap on that stepper. |

The server address comes from the `echo_ha` configuration; the device sends its
MAC in the `X-Echo-Mac` header on every request. v1 has no shared secret.

## 10. Authoring in HTML

The brain authors HTML; `src/echo/ui/render.ts` compiles it to a bundle on
Charlie. The device never parses HTML.

```html
<section data-page="home" data-targets="main,aux" data-title="Cuisine">
  <h1>Bonsoir</h1>
  <p>Chambre {{external.devices.Chambre.temperature}} C</p>
  <button data-on-tap="navigate:recipes">Recettes</button>
</section>
```

* Each `<section data-page="…">` is a page. `data-targets` defaults to both panels.
* Semantic tags map to widgets: `h1`–`h6` → `text` (font 56/28/20…), `p` → `text`,
  `button` → `button`, `img` → `image`, `hr` → `divider`, `ul`/`ol` → `list`,
  `row`/`column` classes → `row`/`col`.
* Style comes from `data-*` attributes: `data-flex`, `data-gap`, `data-pad`,
  `data-pad-x`, `data-pad-y`, `data-bg`, `data-color`, `data-radius`, `data-size`,
  `data-align`, `data-valign`, `data-border` + `data-border-color`, `data-w`,
  `data-h`, `data-grow`, `data-opacity`, `data-scroll`, `data-precision`,
  `data-hidden`, `data-disabled`.
* Events come from `data-on-tap`, `data-on-longpress`, `data-on-enter`,
  `data-on-leave`, `data-on-var`, `data-on-interval`, and
  `data-on-gesture-swipeleft` / `-swiperight` / `-swipeup` / `-swipedown` /
  `-forward` / `-backward`.
* Action shorthand: `navigate:recipes`, `back`, `setVar:core.x=true`,
  `toggleVar:core.x`, `show:id`, `hide:id`, `reload`, `call:devices.toggle?{"name":"Chambre"}`.
  Separate several with `;`, or use a JSON array for nesting (`if`, `wait`).
* Theme and variable overrides: `<meta name="ui-theme" content='{"bg":"#101418"}'>`
  and repeated `<meta name="ui-var" data-path="core.x" data-kind="local">`.

Publish with `PUT /api/echo/:id/ui/html` (body: the markup, or
`{html, theme?, vars?, defaults?, generatedAt?}`). Publishing JSON directly still
works with `PUT /api/echo/:id/ui`.

## 11. Keeping the two sides in sync

Charlie's Zod schema (`src/echo/ui/schema.ts`) is the source of truth. Three
artifacts are generated from it and committed:

| Artifact | Consumer |
| --- | --- |
| `ui-bundle.schema.json` | JSON Schema for editors and validators. |
| `docs/ui-bundle.schema.json` | The firmware repo's copy (diffed by the drift test). |
| `components/echo_screen/include/echo_screen_schema.h` | Enums and limits for the C++ parser. |

`src/echo/ui/schema.test.ts` regenerates the JSON Schema and fails when the
committed copy differs, so a contract change cannot land without updating both
repos. The firmware's `echo_screen_bundle.cpp` enforces the same limits; when a
limit changes, update `UI_LIMITS` in `schema.ts` and `ES_MAX_*` in
`echo_screen_schema.h` together.

## 12. Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Panels show "Waiting for UI from Charlie" | No cached bundle and no Wi-Fi/Charlie reachability. Check the `es_fetch` log lines: the first poll prints the URL, and a non-200 prints `rev poll: HTTP <code>`. A **404** there means the path/port is wrong (`/api/echo/…` on 9300), a **401** means `auth.enabled` is on and the device route is not in the allowlist (`src/auth/middleware.ts`). |
| Bundle rejected, previous UI still shown | A limit in §8 exceeded, an unknown widget type, or an undeclared variable. The parser logs the reason at `es_bundle`. |
| Values stuck at "{{…}}" | The variable is not declared in `vars`, or its getter was never registered. |
| Remote values frozen | Charlie could not be reached: the device keeps the last value and retries about once a second until an answer arrives. (The store records a `stale` flag but nothing dims a stale value yet — see `TODO.md`.) |
| Text renders as boxes | A font size outside 12/16/20/28/40/56, or a glyph outside Latin-1. |
| A label is clipped, a button is a small square | The widget has no width of its own, so it is sized to its content — and a `100%` child of a content-sized wrapper collapses. Give the wrapper `data-w="100%"` (see the sizing note in §4). |
| Touches land somewhere else | The controller reports in **its own** coordinate space, which the module vendor configures and which need not match the panel. Three traps: (1) **the point bytes parsed at the wrong offset and endianness** — this module answers at `0x8150` with `x_lo, x_hi, y_lo, y_hi, size_lo, size_hi`, **no track-id byte**, both pairs little endian, while the datasheet layout (`id, x_hi, x_lo, y_hi, y_lo`) spliced y's low byte onto x's high byte and put a tap on the bottom edge 220 px up the screen; tapping the four corners is what proves the layout (see `gt_poll()`, and `contact ... raw=(x,y)` in the log); (2) a stale `CONFIG_ECHO_DISPLAY_TOUCH_CAL_*` box — the old 245/789/14/1045 had been measured *through* that misparse, and a `Y_MAX` below the real bottom edge pins every touch to the corner `(0,1279)`, where no widget is, so the buttons looked dead while the log said `gesture TAP`; (3) a wrong axis order (`SWAP_XY`) or mirror. This 10.1" unit measures x 12..776, y 16..1267 for its 800x1280 — about one percent inside each edge, which is where a finger centre lands — and that is what the shipped `CAL_*` values say. The boot log's `touch map:` line names the source in use (`calibrated corners` / `announced range` / `raw counts as pixels`), warns when a calibration is ignored because it does not fit the announced range, and warns once when a raw value falls outside the span in use, because a clamped coordinate is a press on a widget nobody touched. Re-measure for another batch by tapping the four corners and reading `contact ... raw=(x,y)`, then set `CONFIG_ECHO_DISPLAY_TOUCH_CAL_*`. |
| A tap does nothing at all | In the order worth checking: (1) **the touch never reached the tree** — publish the probe page with `ECHO_UI_PROBE=1` (see §12.1) and look for `tap on widget "probe-br"`: five 800x230 targets make a miss a physical impossibility, and a missing line narrows it to the mapping or the driver; (2) the widget is not where it looks (see the sizing note in §4, and the row above); (2b) **a plain container under the finger** — `lv_obj_constructor()` sets `clickable = 1` on *every* object, so a `row`/`col`/label/image/rule with no `tap` binding accepted the press and did nothing, leaving no line at all, which is exactly what a 220 px mapping error looked like; the renderer now clears `LV_OBJ_FLAG_CLICKABLE` on that furniture unless it binds `tap` or `longPress`, so the press falls through to the page screen and logs `tap on page background at (x,y): no widget under the finger` — the finger's own position, and the shortest route to a mapping bug; (3) the press drifted past `CONFIG_LV_INDEV_DEF_SCROLL_LIMIT` (25 px) and a scrollable ancestor took it: LVGL sends `LV_EVENT_RELEASED` but only sends `LV_EVENT_CLICKED` when no scroll object engaged, so the tap vanishes with nothing on screen to show for it. The renderer clears `LV_OBJ_FLAG_SCROLLABLE` on every node **and on the page screen**, so only `list`/`scroll` (or a page that asks for `data-scroll`) can steal a tap. Read the log: `es_render` prints `press`/`release` on a bound widget and `tap on widget "id" (n actions)` when a chain runs — press + release without a tap line is a swallowed tap, no press at all is a touch that never arrived. |
| A tap's action has no effect | `es_fetch` logs `action "x" refused: {ok:false…}` (the server answers 200 with an error payload) and the server logs `[ui] action x failed in N ms`. |

### 12.1 The tap probe

A touch that lands where no widget is produces **no log line at all**, so from the
outside "the button does not react" and "the touch never arrived" look identical —
which is how a mis-mapped touch controller stayed invisible for weeks.

`ECHO_UI_PROBE=1` (read in `src/echo/cook/publish.ts`) publishes a diagnostic page
as the **main panel's default page**, so reaching it needs no tap either. It holds
five 800x230 targets, ids `probe-tl`, `probe-tr`, `probe-mid`, `probe-bl`,
`probe-br`, each with a harmless `reload` action: the device logs
`tap on widget "probe-br" (1 actions)`, which says exactly which part of the panel
was reachable. Unset the variable and republish to restore the kitchen UI.

The JSON example in `docs/ui-bundle.example.json` is a complete, valid bundle; the
device's parser accepts it as-is.

## 13. The Echo-Cook template (reference UI)

Charlie owns the template that fills a kitchen: `echo-cook/1`
(`nodejs-apis/src/echo/ui/templates/cook.ts`). It is not a static bundle — it is
compiled from the household's state on every publish.

### Pages

| Page | Panel | Content |
| --- | --- | --- |
| `home` | main | the rack of six timer cards, "recette en cours", the way in (the clock is on the sticky header, §5) |
| `recipes` | main | the 12 most recent recipes; tapping one calls `cook.open` |
| `cook-01`…`cook-NN` | main | one screen per step: the rack, progress, the step, "ensuite :", the step's timer, Précédent/Suivant/Terminer |
| `finished` | main | the rack, then the recap: total time, per-step time, timers used, what the cook said, `Aux courses` / `Refaire` / `Accueil` |
| `ingredients` | aux | the ingredient lines (16 px, one per line, wrapping) |
| `aux-done` | aux | headline of the recap |
| `aux-idle` | aux | clock (`h1`, 56 px) + date (16 px) centred, recipe and timers stacked under a rule |

A recipe is capped at **24 step pages** (the contract allows 32 pages and the
template owns six fixed ones); the tail of a longer recipe is merged into the
last screen rather than dropped.

The root of every page is a column, so the template declares `data-gap` of
**12 px** on the section itself: that is the air between a page's sections. The
rack is a column of two rows and carries a `data-pad-y` of its own (12 px), so
the band keeps air above and below itself while its rows keep the gap between
them. The widget style has no `margin` — spacing is a container's `gap` (between
its children) or its `pad*` (inside its own box) — and a page root that declared
padding would lose the device's 5 px edge margin, which is why only the root's
gap is set.

### Live variables

| Path | ttl | Value |
| --- | --- | --- |
| `external.timers.summary` | 2000 | `Pates 4:32 · Four 12:10` (live only, one line for the 3.5" panel) |
| `external.timers.time1`…`time3` | 2000 | the duration the live timer was set for, `HH:MM:SS`; `00:00:00` in an unused slot |
| `external.timers.name1`…`name3` | 2000 | the live timer's label; empty in an unused slot — `Aucun minuteur` on the first card when nothing is live *and* nothing rang |
| `external.timers.doneTime1`…`doneTime3` | 2000 | the duration the rung timer was set for, `HH:MM:SS`; `00:00:00` when absent |
| `external.timers.doneName1`…`doneName3` | 2000 | the label of a rung timer, coloured `#9E2A2A`; empty when absent |
| `external.timers.count` | 2000 | number of live timers |
| `external.cook.title` | 5000 | the recipe on screen, or "Aucune recette en cours" |
| `external.cook.progress` | 5000 | `2/6` |

The three live cards and the three rung cards always resolve, so the rack never
reflows: an unused slot prints `00:00:00` over an empty name. They are resolved
by `echo/ui/vars.ts` (timers from `skills/timers`, the recipe from the device's
cooking session) and sent as ready-to-print text: the panel does no arithmetic
and no formatting.

### Actions

| Action | Effect |
| --- | --- |
| `cook.open {id}` | start the session on a stored recipe and republish |
| `cook.sync {index}` | remember the step a tap moved to (no publish) |
| `cook.goto {index}` | move the session and republish (voice / REST) |
| `cook.timer {ms,label}` | start a kitchen timer (also recorded in the recap) |
| `cook.note {text}` | remember what the cook said |
| `cook.finish` | stamp the end and publish the recap |
| `cook.close` | drop the session and publish the idle UI |
| `cook.refresh` | re-read the library and republish |
| `cook.addToShopping {id}` | run the recipe's `add-to-shopping` action |

### Voice

`startCooking`, `cookProgress`, `cookNext` and `cookFinish` are tier-1 intents
(`ai/nlu/intents.yml`, `tools/actions/impl/cook.ts`). "J'ai ajoute les oignons"
names the step's timer, advances the session, republishes and says what comes
next; "j'ai fini" publishes the recap. Any other question falls through to the
LLM, whose system prompt is enriched with the recipe and the current step while a
session is live (`echo/cook/session.ts#renderSessionContext`).

### When a bundle is published

* a device reports its `versions` on connect (first paint, and after any reboot);
* `cook.open` / `cook.goto` / `cook.finish` / `cook.close` / `cook.refresh`;
* the `Rafraichir` button on the recipes page.

The library page is baked, so a recipe imported from the web app appears after
one of those (or through `POST /api/cook/:mac/open`, `DELETE /api/cook/:mac`,
which republish too).



