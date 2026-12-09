# Echo-Cook P1 — the kitchen screen (`echo_screen`)

The panel UI is built in C++ and lives entirely in `components/echo_screen`. It
no longer pulls a JSON bundle from Charlie: the pages are defined in code, which
removed the whole parser/renderer/action machinery the old `ui.bundle/1` contract
needed.

The device still talks to Charlie, but only for **data**:

* **timers** — pushed by the brain over the WebSocket (`ECHO_EVT_TIMERS`);
* **recipes / active recipe** — read over the REST API.

The companion document is `docs/P0_INFRASTRUCTURE.md` (hardware, LVGL plumbing,
boot sequence).

## 1. The two panels

| Panel | Id | Content |
| --- | --- | --- |
| 10.1" DSI (touch) | `ECHO_SCREEN_MAIN` | five pages under a sticky header + a nav bar |
| 3.5" SPI (no touch) | `ECHO_SCREEN_AUX` | a clock while idle, the ingredients while cooking |

### 1.1 Main panel — five pages

Every page shares the same skeleton: a growing content column over a fixed nav
bar (`Dashboard` / `Cook` / `Recettes` / `Courses` / `Status`), with the sticky header's height
reserved as top padding.

| Page | Content |
| --- | --- |
| **Overview** | three states. *Cooking*: the recipe (title, `i/n`) and its **step sub-component** (the step text, "Ensuite : …", and `Minuteur 45 min` when that step announces a duration — the button starts the timer the voice path would), then the timer rack (live countdowns and finished rings) and `Terminer le plat`. *Done*: the recipe title and its **digest** — total time, a line per step, `+ n etapes` when the list is cut, the timers it used, what the cook noted — then the rack and `Nouvelle recette`. *Idle*: `Aucune recette en cours`, no action (the library is the `Recettes` tab). |
| **Recipes** | the library, newest first; a tap opens the recipe (`POST /api/cook/<id>/open`) and returns to the overview. `Rafraichir` re-reads the library. |
| **Courses** | the shopping list, read-only; a tap on `Rafraichir` re-reads it from `GET /api/shopping`. Quantity + unit rendered, `taken` items muted with a green dot. |
| **Status** | device diagnostics: uptime, RAM/PSRAM, Wi-Fi, time, panels/touch, sensors, audio, wake word, Charlie link. Refreshed every second. |
| **Dashboard** | the screens the server draws (`updateDisplays` push). One `k` screen at a time; a tap cycles to the next (wrapping), a `n/m` chip shows the position. Swipe still changes pages. |

### 1.2 The sticky header (10.1" only)

A band on the display's **top layer** (`lv_display_get_layer_top()`), so it
survives every page swap. Clock on the left, the speaker-volume stepper just
right of it, Charlie's state + a coloured dot on the right, and the last server
answer in the middle.

| State | Word | Dot |
| --- | --- | --- |
| no WebSocket to Charlie | `Hors ligne` | red |
| connected, waiting for the wake word | `Inactif` | muted |
| recording / follow-up window open | `A l'ecoute` | accent |
| utterance sent, no reply yet | `Un instant...` | amber |
| the reply is playing | `Reponse` | accent |

The band is not clickable (only the volume chips are), so a tap inside it reaches
the page; its height is reserved on every page
(`CONFIG_ECHO_SCREEN_HEADER_HEIGHT`, 56 px). It hides itself whenever the 10.1"
panel is not showing one of the four kitchen pages (the waiting screen,
`echo_status`, OTA, the power overlay). The words are unaccented ASCII on purpose
(the fonts carry Latin-1 and the rest of the UI is written the same way).

### 1.3 The 3.5" panel (aux)

No touch, no gestures — it follows the model.

* **Idle**: the time (`56 px`) and the date, centred.
* **Recipe active**: the ingredients of the dish being cooked, with a `i/n`
  progress line.

## 2. Gestures and navigation

Touch is one LVGL pointer indev on the 10.1" panel (owned by `echo_ui`); the
PAJ7620U2 air sensor publishes `ECHO_EVT_AIR_GESTURE`. Both are handled the same
way and both only navigate on a **horizontal swipe** — forward/backward fires
whenever a hand reaches for the panel, so it stays ignored.

The gesture handler runs on the event-loop task and only posts to a queue; the
UI task drains it and touches LVGL:

* on the **overview while a recipe is cooking** (two steps or more), a swipe moves
  through the recipe's **steps** — a dish that is over has no step to move, so its
  swipe changes page like anywhere else;
* everywhere else, a swipe wraps between the **five pages**;
* the nav-bar buttons and the in-page buttons post an absolute "go to page"
  request, so page navigation is never trapped inside a recipe.
* on the **Dashboard page**, a **tap** (not a swipe) advances through the pushed
  screens `k`; a swipe still moves to the next/previous page.

## 3. Data paths

### 3.1 Timers — WebSocket

The brain pushes the kitchen timers over the WebSocket (they are in memory on the
server, `skills/timers`):

```json
{ "c": "timers", "v": [ { "label": "Pates", "remainingMs": 272000,
                          "durationMs": 480000, "done": false },
                        { "label": "Four", "remainingMs": 0,
                          "durationMs": 600000, "done": true } ] }
```

`echo_ha` parses it into `echo_timers_t` (at most `ECHO_TIMERS_MAX` = 6 entries,
short labels — the WebSocket bridge reassembles a text frame in a 1 KB buffer)
and publishes `ECHO_EVT_TIMERS`. `echo_screen_data.cpp` copies the rack into the
model and stamps each card with the monotonic ms of that push; the getter hands
live cards a `remainingMs` aged to the call instant, and the overview repaints
once a second while a countdown runs (`es_data_timer_ticking()`). A countdown
therefore needs no page republish — and it keeps ticking through a quiet socket,
re-anchoring on every push.

The array is a **whole-rack snapshot in creation order**: the live timers and the
rings (`done: true`) are one chronological list, capped by the server at
`PANEL_TIMERS_MAX` = 6. The panel paints a `done` card red, and the heading
("Minuteurs") and its divider are hidden while the rack is empty. The rack itself is
state-independent: it is painted in the overview's three states, so a countdown keeps
ticking after the dish it was started for is finished. A push is sent
every time the rack changes — a timer is set, one rings, one or all are cancelled
— and once to a device the moment it connects (it then catches up on the timers
that were already running).

### 3.2 Recipes / active recipe — REST

`echo_screen_rest.cpp` runs one small task. It re-reads
`GET /api/recipes?limit=<N>` every `CONFIG_ECHO_SCREEN_DATA_REFRESH_MS` (and on
`Rafraichir`), fills `es_recipe_t[]` and bumps the model revision. It uses the
same server as the WebSocket (`echo_ha_get_server()`), on the REST port
(`CONFIG_ECHO_SCREEN_HTTP_PORT`, 9300), with the `X-Echo-Mac` header.

A tap on a recipe posts `{id}` to `POST /api/cook/<id>/open`; the step view's timer
button posts `{ms,label}` to `POST /api/cook/<id>/timer`; a swipe over the steps
posts `{index}` to `POST /api/cook/<id>/step`; `Terminer le plat` posts `{}` to
`POST /api/cook/<id>/finish`; `Nouvelle recette` sends `DELETE /api/cook/<id>`
(idempotent, so a second tap is harmless). All five go to the cooking skill
(`skills/cook/api.ts`), which keeps the in-memory session keyed by the device
MAC (the route id is the dashed MAC, normalised server-side).

The session itself is **read** with `GET /api/cook/<id>`, which answers the
device's own session — `null` when nothing is cooking — carrying `stepTexts`
(the steps the overview prints), `stepTimers`, `ingredients` (printable lines the
3.5" panel prints verbatim, `"200 g farine"`) and, once the dish is over, `recap`.
The task reads it when the **Cook** page comes on screen and then every
`CONFIG_ECHO_SCREEN_ACTIVE_REFRESH` (default 20 s), so a voice turn or the browser
that moves the step, opens a recipe or finishes the dish shows up on the panel
without a manual refresh. `finish` and `DELETE` trigger a re-read at once, so the
digest — or the idle overview — follows one round trip later.

`stepTimers` is one entry per step, the delay to start and the text to print, or
`null` when the step names no duration — a step with no time has no button:

```json
{ "stepTexts": [ "Eplucher les oignons", "Les faire revenir 5 min" ],
  "stepTimers": [ null, { "ms": 300000, "text": "5 min" } ] }
```

The button posts that `ms` back verbatim, with the step as its label (`"Etape 2"`):
the label is the step, never the duration, because the timers service swaps a live
timer **by label** — pressing the button twice restarts that step's timer instead of
cancelling another one. The delay itself comes from the same `primaryDurationMs()`
the voice path reads, so tapping starts exactly the timer a spoken "mets un minuteur"
would.

`recap` is what the overview prints on a finished dish:

```json
{ "totalMs": 2497000,
  "steps": [ { "text": "Eplucher les oignons", "ms": 305000 },
             { "text": "Les faire revenir 5 min", "ms": 300000 } ],
  "timers": [ { "label": "Etape 2", "ms": 300000 } ],
  "notes": [ "j'ai ajoute les oignons" ] }
```

`steps[].ms` is `0` for a step nobody reached — the digest prints `non faite` rather
than an instant step — and the panel lists what its rows hold (the first steps, the
timers, the notes), counting the rest as `+ n etapes`.

A swipe paints the step immediately and posts it to Charlie before returning:
the step is **server-authoritative**, so the panel and a voice turn ("on en est
où ?") read the same step. A finished dish keeps `finishedAt` set: the panel reads
that as "over", the overview paints the digest (the same one a spoken "j'ai fini"
publishes) and the 3.5" panel falls back to its clock. The digest stays until the
session is gone — `Nouvelle recette`, the browser, or any `GET` that answers `null`
— so the cook can read it after the dish is served.

### 3.4 Dashboard — WebSocket push (`screensUpdates`)

The **Dashboard** page renders the screens the brain draws
(`dashboard/screensUpdates`), pushed over the WebSocket every `refreshTime`:

```json
{ "c": "updateDisplays", "v": [
  { "k": 0, "texts": [ { "v": "Salon", "ts": 1, "cx": 24, "cy": 24 },
                       { "v": "21.5 C", "ts": 3 },
                       { "v": "Hors ligne", "ts": 2, "cx": 24, "cy": 140 } ] },
  { "k": 1, "texts": [ { "v": "Cuisine" }, { "v": "20 C", "ts": 3 } ] }
] }
```

`echo_ha` parses it into `echo_ha_displays_t` (up to `ECHO_DISP_SCREEN_MAX` = 4
screens of up to `ECHO_DISP_TEXT_MAX` = 8 texts each — the WebSocket bridge
reassembles a text frame in a 4 KB buffer) and publishes
`ECHO_EVT_HA_DISPLAYS`. `echo_screen_data.cpp` copies it into the model; the page
paints the current `k` on the next UI task tick, so no page is republished for a
counter.

The panel owns the rendering. `ts` is a font multiplier mapped to the panel's own
sizes (`1` → 16 px, `2` → 20, `3` → 28, `4+` → 40). A text with a non-zero
`cx`/`cy` is placed at that pixel inside the content area (below the sticky
header); a text with no position flows down from the top. `r` (rotation, degrees)
is carried in the model but not rendered yet. The dashboard is main-panel only;
the 3.5" aux view is untouched.

### 3.3 Shopping — REST

`echo_screen_rest.cpp` runs one read-only task. It re-reads `GET /api/shopping`
every `CONFIG_ECHO_SCREEN_SHOPPING_REFRESH` (default 30 s) and only while the
Courses page is on screen. It fills `es_shop_item_t[]` and bumps the model
revision. The panel renders `quantity` + `unit`; a `status == "taken"` line is
muted with a green dot.

## 4. Threading

* **UI task** (`echo_ui`) runs the service hook inside the LVGL lock: it drains
  the nav queue, then ticks the pages, the aux view and the header. Every LVGL
  call happens here.
* **Event-loop task**: gestures and the WebSocket timer push only write the model
  under a mutex (or post to the nav queue); they never touch LVGL.
* **REST task**: HTTP only; results go into the model through the `es_data_*`
  setters, which the UI task picks up on its next tick.
* **Panel writes stay on one core**: the UI task is pinned to CPU0 — where the
  3.5" panel's SPI interrupt lives — because esp_lcd's SPI bus release races the
  SPI ISR in the packaged ESP-IDF (`spi_bus_lock.c`, Load access fault at address
  0; see `P0_INFRASTRUCTURE.md` → LVGL UI). The aux flush also sends 8-row chunks
  (`SPI_CHUNK_ROWS` in `echo_display_spi.cpp`) so one frame costs ~60 bus
  acquisitions instead of 480, which is what keeps that release path out of the
  hot loop.

The pages rewrite a label only when the model revision moved (or, for the status
page, on a 1 s heartbeat), so the panel is idle between changes.

## 5. Configuration

| Kconfig | Default | Meaning |
| --- | --- | --- |
| `CONFIG_ECHO_SCREEN_ENABLED` | `y` | Build the kitchen screen. |
| `CONFIG_ECHO_SCREEN_HTTP_PORT` | `9300` | Charlie REST API port (WebSocket bridge: 9303). |
| `CONFIG_ECHO_SCREEN_DATA_REFRESH_MS` | `20000` | Recipe-library refresh interval. |
| `CONFIG_ECHO_SCREEN_RECIPES_LIMIT` | `12` | Recipes kept in RAM. |
| `CONFIG_ECHO_SCREEN_SHOPPING_REFRESH` | `30000` | Shopping-list refresh interval (Courses page only). |
| `CONFIG_ECHO_SCREEN_SHOPPING_LIMIT` | `24` | Shopping items kept in RAM. |
| `CONFIG_ECHO_SCREEN_ACTIVE_REFRESH` | `20000` | Active cooking session re-read interval (Cook page only). |
| `CONFIG_ECHO_SCREEN_USE_MOCK_DATA` | `y` | Seed timers/recipes at boot (bench, no server). |
| `CONFIG_ECHO_SCREEN_HEADER_ENABLED` | `y` | Sticky header on the 10.1" panel. |
| `CONFIG_ECHO_SCREEN_HEADER_HEIGHT` | `56` | Header height, px (reserved on every page). |
| `CONFIG_ECHO_SCREEN_HEADER_ANSWER_MS` | `8000` | How long a server answer stays in the band. |
| `CONFIG_ECHO_SCREEN_HEADER_VOLUME` | `y` | Volume stepper in the band (needs `ECHO_AUDIO_ENABLED`). |
| `CONFIG_ECHO_SCREEN_HEADER_VOLUME_STEP` | `5` | Volume change per tap. |

## 6. Files

| File | Role |
| --- | --- |
| `echo_screen.cpp` | core: nav queue, service hook, gesture routing |
| `echo_screen_pages.cpp` | the five 10.1" pages + nav bar + widgets |
| `echo_screen_aux.cpp` | the 3.5" panel (clock / ingredients) |
| `echo_screen_header.cpp` | the 10.1" sticky header (top layer) |
| `echo_screen_data.cpp` | the in-RAM model + mock seed + timer/dashboard push |
| `echo_screen_rest.cpp` | the REST task (recipes, shopping, cook open/timer/step/finish/close + session read) |
| `echo_screen_internal.h` | model + cross-file API |
| `include/echo_screen.h` | public API (`echo_screen_init` / `echo_screen_ready`) |

The public API is deliberately tiny; nothing outside the component reaches in.

