# Charlie — NLU & conversation context

One **deterministic** first tier for the brain, and the conversation state that lets
an elliptical command resolve without an LLM: *"coche le lait"*, *"vide la liste"*,
*"j'ai ajouté les oignons"*, *"et le salon aussi"*.

```
                                  utterance
                                      │
   ┌──────────────────────────────────▼───────────────────────────────────┐
   │ a question is pending?  ──yes──▶ the answer fills its slot, the      │
   └──────────────────────────────────┬───────────────────────────────────┘
                                      │ no          original intent re-runs
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────┐
   │ global intents          intents.yml `intents:` — always available    │
   └──────────────────────────────────┬───────────────────────────────────┘
                                      │ no match
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────┐
   │ context intents         `contexts.<ws>.intents:` — only while <ws>   │
   └──────────────────────────────────┬───────────────────────────────────┘
                                      │ no match   is in the foreground
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────┐
   │ intent carry-over       "et le salon aussi" → last intent + new      │
   └──────────────────────────────────┬───────────────────────────────────┘
                                      │ no match   target
                                      ▼
   ┌──────────────────────────────────────────────────────────────────────┐
   │ workspace router        Naive Bayes, last resort: guess the          │
   └──────────────────────────────────┬───────────────────────────────────┘
                                      │ no match   workspace, retry
                                      ▼
                             LLM fallback (`flow.agentic.enabled`)

   after any executed intent: record its workspace → that is the next turn's focus
```

## Where the pieces live

| File | Responsibility |
| --- | --- |
| `nlu.ts` | the classifier: fuzzy trigger matching, slot extraction, `fromFocus` |
| `french/intents.yml` | the house's vocabulary — intents, contexts, slots, synonyms |
| `french/config.yml` | **how French looks**: filling words, number words, pronouns, politeness, discourse markers, clause openers |
| `french/index.ts` | the loader of both, normalized once at load (`normalize.ts` holds the folding, so the data can be read without importing the engine) |
| `utils.ts` | string comparison (`compareTwoStrings`) and the filling words |
| `router.ts` | the workspace router: load, gate, classify (a pure sparse sum) |
| `router.features.ts` | the hashed features, **shared** by the trainer and the runtime |
| `train-router.ts` | offline trainer: corpus → `workspace.model.json` |
| `workspace.model.json` | the committed model (~144 kB, 7 classes) |
| `mine.ts` | offline: **two** reports — the fuzzy wins that became data, and what the router could **not** classify, with the closest trigger |
| `mine.logic.ts` | the pure half of that tool: reading a turn line back, and which wins are worth a report |
| `suggest.logic.ts` | the completion ranking: what the house already knows, and **nothing generated** |
| `suggest.sources.ts` | where the candidates come from: the shipped corpus (read once, cached) and the house names |
| `trace.ts` | the context trace: one compact line per turn, the detail behind `NLU_TRACE` |

The state it reads lives next door:

| File | Responsibility |
| --- | --- |
| `../flow.ts` | the pipeline above, and where the focus is written after a turn |
| `../memory.ts` · `../memory.types.ts` | the focus: `peekContext()`, TTL, keyed by `user ?? sessionId` |
| `../memory.logic.ts` | `WORKSPACE_BY_INTENT`, `WORKSPACE_BY_SCREEN` |
| `../pending.ts` | a question the assistant asked, waiting for its answer |
| `../undo.ts` | the one-turn undo of the last reversible action |
| `../../skills/contexts.ts` | how a skill lends its context (`workspace`, `focus`) to a turn |

## Three phenomena, and why no LLM

| Phenomenon | Example | What it actually needs |
| --- | --- | --- |
| **Ellipsis** (verb alone) | *"vide la liste"* | which object we are talking about |
| **Anaphora** (pronoun) | *"coche-le"*, *"éteins-la"* | which referent is active |
| **Topic** (activity) | *"j'ai ajouté les oignons"* | which activity is in progress |

None of them needs reasoning. All three need **state plus a lookup**, which is why an
LLM is the wrong tool here: it would cost hundreds of milliseconds of CPU for a
`Map.get()`. The LLM keeps only what is genuinely open language.

## The focus: conversation state, not a dialogue history

> The context is not a log of what was said. It is a **workspace** with a **focus**
> and a **TTL**.

An elliptical command is "a command against the current focus", so the whole job is to
know the focus — cheaply.

```ts
// ../memory.types.ts
export interface ConversationContext {
    activeDeviceId?: string;               // pre-existing (device anaphora)
    activeDeviceName?: string;
    activeRoomId?: string;
    lastIntent?: string;                   // what the previous turn executed
    lastSlots?: Record<string, string>;
    workspace?: string;                    // the foreground workspace
    entities?: Record<string, string>;     // { text: 'lait', … }
    screen?: string;                       // what is displayed (echo screen / web route)
    room?: string;                         // where the utterance came from
    user?: string;
    at: number;                            // TTL, purged by the memory sweep
}
```

- Keyed by `user ?? sessionId` (`contextKey`), evicted by the memory sweep that
  already runs (10 min by default, `settings.memory.contextTtlMs`).
- `peekContext(scope)` is the **synchronous** accessor the pipeline uses: it reads the
  in-memory `Map`, never the profile, never the database. That is the repo rule —
  *"must be cheap (memory, not the network)"* — and it is what lets a context be
  resolved on every single turn.
- Nothing here is durable. A restart forgets the conversation, exactly like a timer.

## A context is a workspace

A **workspace** is one conversation domain: `shopping`, `cooking`, `recipes`,
`timers`, `devices`, `media`. It is **declared by a `SkillContext`** — the pattern
already existed for cooking (`skills/cook/index.ts`); the others are the same shape,
not a second mechanism.

```ts
// ../../types.ts
export interface SkillContext {
    name: string;
    workspace?: string;      // defaults to `name`
    resolve(turn: SkillTurn): Promise<SkillContextState> | SkillContextState;
}
// SkillContextState: { active, prompt?, workspace?, focus? }
```

`resolveContextsOf` (`../../skills/contexts.ts`) aggregates the active contexts into
`{ names, prompts, workspace?, focus }`. The `names` enable the scoped intents for the
turn; the `prompt` is the same information handed to the LLM fallback; `focus` is the
entity bag `fromFocus` slots read.

**Activation rule** — a workspace context is active when the **current focus is its
workspace**:

```ts
// skills/shopping/context.ts
resolve: (turn) => {
    if (turn?.focus?.workspace !== 'shopping') return { active: false };
    const item = turn.focus.lastSlots?.text;
    return { active: true, workspace: 'shopping', ...(item ? { focus: { text: item } } : {}) };
};
```

That is one `Map` read — no shopping-list query on every turn — and it matches common
sense: we keep talking about what we were just talking about.

Two tables establish the focus, and neither is guessed:

| Table | Written by | What it means |
| --- | --- | --- |
| `WORKSPACE_BY_INTENT` (`../memory.logic.ts`) | `flow.ts`, **after** an intent executes | "ajoute du lait à la liste" makes the next turn's *"coche le lait"* resolvable |
| `WORKSPACE_BY_SCREEN` (`../memory.logic.ts`) | `flow.ts`, from `AskOptions.screen` | an open **Courses** tab is a context in itself, on the very first turn |

## The verb is the `start`

**A one-word `start` is the verb.** An intent whose trigger is a bare word carries the
context on its own: the rest of the sentence becomes its slot, and `fromFocus` supplies
the object it left out.

```yaml
contexts:
  shopping:
    workspace: shopping
    intents:
      takeShoppingItem:
        starts: [coche, raye, prends, "j ai pris"]   # "coche" IS the verb
        slots: [{ key: text, fromFocus: text }]
      clearList:
        starts: [vide, efface]
```

```
"coche le lait"   → takeShoppingItem { text: lait }
"coche"           → takeShoppingItem { text: <the item at hand> }
"vide la liste"   → clearList
```

**Why there is no `verbs:` table** — one existed, then was removed. It duplicated the
`starts`, and the routing it fed was never reached: `findIntent` already matches the verb
through `starts`, *fuzzily* (≥ 0.75) **and with slot extraction**, whereas a table lookup
required an exact word and left the slots empty. One source of truth for a trigger:
`starts`.

## A workspace with no context is a dead end

`WORKSPACE_BY_INTENT` can put a turn in a workspace that ships **no context at all** — and
then nothing answers for it. That is exactly what happened to recipes:

```
[nlu-context] "sauvegarde la" | via=none | contexts=[] | ctxWs=- (focus ws=recipes) | router=recipes 1.00/1.00
[nlu] Cannot find intent for sauvegarde la
```

The router was **sure** (1.00/1.00), the memory had persisted `ws=recipes`, and the turn
produced nothing at all: `searchRecipe` set the workspace, no context claimed it, and the
elliptical follow-up matched nothing. The router's retry even ran — it switched to `recipes`
and found an empty context list to unlock from.

`skills/recipes/context.ts` + `contexts.recipes` close it, on the shopping template:

| | shopping | recipes |
| --- | --- | --- |
| provider | `shopping/context.ts` | `recipes/context.ts` |
| entity published | `text` (the item at hand) | `recipe` (the query that was searched) |
| scoped intents | `takeShoppingItem`, `clearList` | `saveRecipe` |

The published entity is the **search query**, and that is enough: the candidate the voice
announced is recomputable from it (the same rating ranking, index 0), so nothing has to
survive the turn — the pipeline writes the focus **after** an action ran, and a cache an
action set would be overwritten.

### What belongs to the workspace, and what does not

**Scoped means the phrase leans on the conversation.** `saveRecipe` is scoped for two
reasons: its bare forms collide with another meaning (`enregistre la recette` is
`saveScanToRecipes` — the document you scanned — outside the workspace, and the scoped
trigger wins the exact tie, which is what a context is for), and "ajoute **la**" needs an
antecedent. A scoped intent is **unreachable cold**, so anything that has to work from an
echo, with no prior search and no tab open, cannot live here.

`addRecipeIngredients` therefore stays **global**, with one `fromFocus` slot doing the
work of two declarations:

```
"ajoute les ingrédients de la recette au poulet basquaise"   → the phrase names its recipe
"ajoute ses ingrédients" / "…aux courses"                    → the object comes from focus(recipe)
"ajoute ses ingrédients"   with no recipe at hand            → the action **asks** which one
```

That last line is the difference between asking and inventing: a leftover query
("courses", from the tail of a phrasing) used to be sent to the site, which would import
whatever it ranked first — a random recipe's ingredients on the household list. **The
action asks** (`setPending`, like "tu veux dire « X » ?") instead of ever importing at random.

Two rules this had to state, because guessing would be wrong:

- **"ajoute la" means the recipe, never its ingredients.** The house asked for the recipe;
  the ingredients are asked for **by name** ("ajoute les ingrédients *aux courses*"). And
  "ajoute ses ingrédients" used to add an item literally called *"ingredients"* to the
  shopping list — which is why the specific intent must declare the phrasing: a generic
  `ajoute <article>` matches it at 0.78 and swallows it.
- **Tightening the generic triggers makes it worse, not better** (measured): removing the
  article from `addShoppingItem`'s `starts` makes `ajoute` match **exactly**, and
  `extractIntent` ranks by **score before length** — so a 1.0 one-word trigger beats the
  0.78 long trigger that was holding the specific intent. The fix is always to *declare the
  phrasing on the specific intent*, never to make the generic one blunter.

## A command prefaced by an agreement

Agreement words are **lead-ins when something follows them**:

```
"ok ajoute la"   → the command (saveRecipe)     ✅
"ok"             → confirm (a bare agreement)   ✅
```

`prepared()` already falls back to the whole sentence when stripping leaves nothing, which
is what keeps a bare `ok` / `d'accord` a confirmation — the same mechanism that makes
`merci` match `thanks`. Without them in `LEAD_INS`, a one-word conversational intent scored
an exact 1.0 on the first word and swallowed the real command into its own `freeText`: the
turn answered *"d'accord"* to a request it had just thrown away. `confirm`'s triggers and
`LEAD_INS` are kept deliberately in sync.

## A value stops where the next clause begins

A slot is free text, and it ends where the **following clause** starts — but the word that
opened that clause stayed inside the value. Measured, and none of them resolves to anything:

```
"mets la clim du salon à 22"         → room "salon a"       (the number slot took the 22)
"ferme le volet du bureau à 30"      → room "bureau a 30"   (nothing took the 30)
"mets le minuteur des pâtes à 5 min" → text "pâtes a"
"mets la clim à 22"                  → room "a"
```

`stripClauseTail()` (+ `CLAUSE_OPENERS`) cuts the value before the opener that introduces a
**number**, and drops a **trailing** opener — the clause it opened was consumed by another
slot. The cut is safe because a **name** is never followed by a number there: "salle **à**
manger" keeps its "à". That is the same trap that made the shortcut "put `à` among the
filling words" rename a room, and it is why the delimiter had to be a *phrase*, not a word.

Two invariants worth keeping:

- **A free-text slot never keeps the opener of the next clause, and is never a lone opener.**
- **A destination phrase is not a clause.** `stripDestinationPhrases` runs first, so
  "ajoute du lait **à la liste**" is `text: lait` — and `askShoppingList` keeps its
  "liste de courses" trigger, which sits at the very end of its own phrase.

## `fromFocus`

A slot can be filled by the conversation instead of by the sentence:

```yaml
slots:
  text:
    type: string
    filterFillingsWords: true
    fromFocus: text      # filled from focus.text when the utterance gives nothing
```

`findIntent(text, { contexts, focus })` fills it **after** extraction, so an explicit
object always wins over the focus.

`fromFocus` is declared **per intent** (`slots: [{ key, fromFocus }]`), never globally on
the slot: a global flag would make `addShoppingItem` or `searchRecipe` inherit the last
object the house talked about — exactly what a bare *"ajoute"* must not do.

## Intent carry-over: "et le salon aussi"

`lastIntent` / `lastSlots` are already in the focus. A continuation re-runs the classifier
**with the previous intent's own trigger**, so the whole slot extraction is reused verbatim
— no second grammar:

```ts
const target = continuationTarget(text);          // "et aussi du chocolat" → "du chocolat"
const trigger = firstTrigger(lastIntent);         // addShoppingItem → "ajoute du"
for (const c of carryOverCandidates(trigger, target)) {
    res = findIntent(c, { contexts, focus });     // first match wins
    if (res) break;
}
```

**One frame, every workspace.** This used to be a `repeatLast` intent declared *per
workspace* in `intents.yml` — which is why it worked for devices and silently failed for
the shopping list: `"et aussi du chocolat"` resolved to nothing at all. A continuation is a
cross-workspace phenomenon (the same utterance shape, whatever the house was last talking
about), so it belongs once, in the pipeline, and never once per workspace in a table.

Two details the frame had to get right, both measured on a real log:

- **The particles are stripped anywhere, not only at the front.** `"et ajoute aussi du
  chocolat"` matched nothing because `aussi` sat between the verb and its object — a trigger
  has to be *contiguous* (`addShoppingItem` starts with `ajoute du`).
- **A continuation must name something.** `"et toi ?"` and `"et alors"` are discourse:
  replaying the previous verb on them would append *"toi"* to the shopping list. Device
  intents protect themselves (an unresolvable target makes the action ask for a room); the
  shopping list accepts any text by design, so the guard lives in the vocabulary
  (`DISCOURSE_ONLY`) — on the side that has no other defence.

An explicit verb always wins: `"et vide la liste"` is `clearList`, not a repeat.

## Pending slot: a question in the middle

Some answers only exist because the assistant asked. `../pending.ts` generalizes the
voice-profile pending machine into a reusable one:

```ts
setPending(scope, { slot: 'room', intent: 'setBrightness', slots, options, reason });
answer(scope, text);   // → the intent to run, slot filled; consumes the question
```

When a device action finds several candidates it no longer leaves *"Plusieurs appareils
correspondent. Précise la pièce"* hanging (three names in database order, no ranking, and it
asked for a **room** while naming **devices**). It now proposes **one** candidate — the
closest name across the whole house (`bestHouseMatch`) — as a **closed question**:

```
"la lampe"        →  "Tu veux dire « Lampe du bureau » ?"
"oui"             →  setBrightness { deviceName: "Lampe du bureau", number: 50 }
"non"             →  cancelled, nothing happens
```

The answer fills the **object** (`deviceName`), which `findDevices` resolves before anything
else — so the name cannot land in a slot it does not fit. `answer()` reads a bare agreement
against the NLU's own `confirm` triggers and a refusal against `deny` (never a second list),
and the question is consumed either way — asked once — and goes stale after **60 s**, so a
later unrelated sentence is never swallowed by it.

**One candidate is the voice's constraint**: an echo has no menu, so a list would be a
question nobody can answer. The web **does** render a list, and it is wired: the candidates
travel with the reply (`chat-server.ts` sends `{ c: 'text', v, options }`, read back from the
pending question the turn just asked), the chat shows them as **clickable chips**, and a click
goes back as ordinary text — the very path a typed answer takes, which `pending.answer`
consumes. No second endpoint, no second intent, and nothing ever volunteered: the list is
empty unless a command needed its object named.

**The rule, and its limit.** Any reply that says *"I don't know which X"* offers the closest
X — but only when there is a **needle** to compare against:

| site | needle | what it does |
| --- | --- | --- |
| `takeShoppingItem` | the name that was said | offers the closest line **still to buy** — "coche pain de mii" → *"Tu veux dire « Pain de mie » ?"* |
| an ambiguous device control | the free text | offers the closest device of the house (`bestHouseMatch`) |
| `recipes.which` | **none** — the query is empty, which is *why* it asks | asks openly: listing titles would be an arbitrary order, i.e. exactly what the ranked candidate replaced |

A line already in the basket is never proposed (`closestItem` filters on `status`): offering
it would be proposing to check a box that is checked. The question itself is one string
(`candidate.confirm`) for every site — one phrasing per mechanism, never one per domain.

## The screen & the room

The strongest context is often not a prior turn but what the caller is looking at — and
where the device is.

- `AskOptions.screen` — the web UI sends its active tab with every `/ws/chat` frame
  (`AiPage.jsx`), and the REST fallback sends it too (`../api.ts`). `WORKSPACE_BY_SCREEN`
  turns that tab into a workspace **for this turn only**: the screen outranks the stored
  focus, and is never persisted.
- `AskOptions.room` / `SkillTurn.room` — the room the utterance came from. Plumbed
  through the whole chain, but not yet fed by the echo (a noted follow-up).

## Optimistic action + undo

Understanding perfectly is not required when a wrong guess is cheap. The assistant acts
on its best hypothesis, **says what it did**, and `../undo.ts` makes it reversible:

```ts
setUndo(scope, { label, reply, run });   // the last reversible action
takeUndo(scope);                         // consumed once; stale after 120 s
```

`deny` / `undo` (*"non, pas ça"*, *"finalement non"*, *"annule ça"*) runs the pending record
when there is one — and otherwise keeps its ordinary meaning. Wired for
`takeShoppingItem`, `clearList` (the whole list is restored, item by item) and
`changeDevice` (the previous power/level is captured **before** the write).

Corollary: a context intent the voice must execute **needs a tier-1 action of the same
name** (`takeShoppingItem`, `clearList`). Without one, the classifier matches the intent
and `flow.ts` finds no action to run — the command silently falls through to the LLM.

## The workspace router (a small model, not an LLM)

The last resort, after *every* deterministic stage. It answers exactly one question —
*which workspace is this utterance about?* — and the pipeline retries with that workspace
in the foreground.

- **Model** — multinomial Naive Bayes over hashed features (`ROUTER_VOCAB` = 4096): word
  unigrams **plus character trigrams**, because the input is ASR output and
  typos/mishearings are the norm. `router.features.ts` is shared by the trainer and the
  runtime, so the two can never disagree.
- **Training** — `train-router.ts` reads `nlu-corpus-fr.md`, maps each line's intent to
  its workspace (`WORKSPACE_BY_INTENT`) and writes `workspace.model.json`. It prints a
  held-out evaluation: **3850 samples, 80.4 %**, 7 classes, 2320 features, ~144 kB.
- **Uniform priors** — the corpus is heavily imbalanced (`none` alone is 2249/3850) and an
  empirical prior drowns the rare workspaces (`timers`, `cooking`). A router wants
  balance, not the corpus's own distribution.
- **It cannot invent an action.** A guess only *unlocks* a workspace's scoped intents,
  which still have to match the text. A wrong guess adds candidates that do not match —
  never a command nobody asked for.
- **It abstains** below `score ≥ 0.6` **and** a lead over the runner-up of `≥ 0.15`; the
  `none` class always abstains.
- **Fail-open** — no model file → `classifyWorkspace()` returns `undefined` and the
  pipeline is exactly the deterministic one.

Cost: one sparse sum at inference (microseconds), no network, no native dependency.

## Tracing the context

Every turn writes **one line** to the activity log (console *and* the `activities`
collection), so a decision can be read back instead of guessed:

```
[nlu-context] "coche le lait" | via=router | intent=takeShoppingItem |
  contexts=[shopping] | ws=shopping |
  focus(ws=shopping lastIntent=addShoppingItem lastSlots=text) |
  router=shopping 1.00/1.00
```

- **`via`** names the stage that resolved the turn: `pending`, `intent`, `carry-over`,
  `router`, or `none` (nothing matched — the LLM fallback).
- **`focus(...)`** is the focus the turn *started* from: the workspace, the screen, the room,
  the previous intent and the slot names it carried.
- **`router`** is never silent: a refusal prints its **reason**, because "it did not fire"
  is indistinguishable from a bug. `refus(no-model)`, `refus(none-class:shopping 0.91/0.88)`,
  `refus(low-score:devices 0.55/0.04)`.

`NLU_TRACE=1` adds the detail around that line:

| Line | What it tells you |
| --- | --- |
| `focus-in: …` | the focus the turn started from, plus the `screen → workspace` decision |
| `contexts: [shopping] ctxWs=shopping focus={text}` | which contexts claimed the turn, and the entity bag they published |
| `ctxWs=- (focus ws=recipes)` | the conversation is about a workspace **no context answers for** — the state that used to print a bare `ws=-` and read as "no workspace" |
| `carry-over: "ajoute du" + "du lait" → addShoppingItem ("ajoute du du lait")` | what the carry-over replayed, and the candidate that matched — or `→ no match` |
| `carry-over: "…" but no last intent to repeat` | a spoken continuation with nothing to continue |
| `router: agrees with ws=shopping — nothing to switch` | the router's most valuable verdict: *this utterance belongs to the workspace you are already in* (silence here used to be indistinguishable from a crash) |
| `match=<ajoute des> 0.78` | the trigger that won and its score — **a fuzzy win is the signature of a phrasing nobody declared**: the classifier had to forgive it, and the leftover became data |
| `router: switch(→recipes) → nothing to unlock (contexts=[])` | the router was sure and had nothing to route *to*: the workspace ships no context, or its vocabulary does not cover the phrasing |
| `focus-out: ws=shopping lastIntent=takeShoppingItem lastSlots=text` | what was persisted for the next turn |

Events that are not per-turn are logged as they happen, always:

| Line | Where it comes from |
| --- | --- |
| `pending: setBrightness waits for a room (3 candidates)` | `devices.ts`, when the question is asked |
| `pending: "la cuisine" answered → setBrightness` | `flow.ts`, when the answer is consumed |
| `undo: "non, pas ça" → took back Lumière du salon` | `flow.ts`, when an action is taken back |

Traces are **best-effort**: `trace()` swallows a logging failure, because a house that
cannot write a log line must still answer the person in front of it.

## Completing what is being typed

The chat input offers completions from **what the house already knows** — never a generated
sentence:

```
"allume la lum"   → allume la lumière | allume la lumière du salon | allume la lumière du bureau
"mets la clim"    → mets la clim à 22 | mets la clim à 25 | mets la clim à 18
```

`GET /api/assistant/suggest?q=` answers `{ suggestions }`: `suggest.sources.ts` reads the
shipped corpus (once, cached) plus the device and room names, and `suggest.logic.ts` ranks
them — finishing the sentence you started (score 1) beats finding a word inside one (0.8),
then **this person's own habit**, then the shortest, then the source.

Two clickable things, deliberately different:

| where | a click | why |
| --- | --- | --- |
| a chip inside an answer | **sends** | it *answers a question* the assistant just asked |
| the list above the input | **fills the field** | it *completes the sentence being written* |

**Nothing is generated**: every row is a sentence that exists somewhere. That is what makes it
safe (no model, no invention) *and* what makes it worth showing — it teaches the vocabulary the
house understands, which a new household cannot guess. It also fails in the useful direction: a
suggestion that does not resolve is a vocabulary gap the person just found.

**What is not wired: the history.** `suggest.logic.ts` ranks by `uses`, and nothing fills it:
the activity log does not carry **who** said a line (`[nlu-context]` writes the text, the
verdict and the trace), and the conversation log is per session, in memory. A per-profile
source needs the user on the record first.

## Choices worth keeping

| # | Choice | Why |
| --- | --- | --- |
| **D1** | Extend `SkillContext` / `resolveContextsOf`; no new registry | a workspace *is* a context, and a context is already a testable unit |
| **D2** | `fromFocus` per intent, not global to the slot | a global flag would make `addShoppingItem` / `searchRecipe` inherit the last object |
| **D3** | A workspace activates by **topic** (`peekContext().workspace`), never by querying the list | "cheap: memory, not the network" — the context is resolved on **every** turn |
| **D4** | A context intent needs a tier-1 action of the same name | otherwise the classifier matches and nothing can run it without the LLM |
| **D5** | Carry-over replays `firstTrigger(lastIntent)` through `findIntent` | zero duplicated grammar, and slot extraction is reused verbatim |
| **D6** | The router is a Naive Bayes on n-grams, not an LLM | 144 kB, microseconds, no native dependency — and it replaces no deterministic stage |
| **D7** | No `verbs:` table — a one-word `start` is the verb | the table duplicated `starts`, and the routing it fed was unreachable |

## Growing the vocabulary

**A new global intent** — add it under `intents:` in `intents.yml`, with its `slots` and
the shared `synonyms`. Nothing else changes.

**A new elliptical command** — it belongs to a workspace: add the intent under
`contexts.<ws>.intents`, give it a **one-word `start`** (that *is* the verb), declare its
`fromFocus` slot if the object can be left out, and give it a **tier-1 action of the same
name** in `tools/actions/impl/`.

**A new workspace** — write a `SkillContext` next to its skill (like
`skills/shopping/context.ts`), register it in `skills/index.ts`, add the
`WORKSPACE_BY_INTENT` rows for the intents that put it in the foreground, and — if it can
be guessed cold — a `WORKSPACE_BY_SCREEN` row. Then retrain the router.

## Tests & retraining

```
npx jest src/ai/nlu src/skills      # the suites below
npx tsx src/ai/nlu/train-router.ts  # retrain (prints the held-out accuracy)
npx tsx src/ai/nlu/mine.ts          # what the router could not classify
```

`nlu.test.ts` covers triggers, slots, `fromFocus` and the carry-over helpers;
`nlu.contexts.test.ts` the context precedence; `router.test.ts` the features, the
classification and the gates; `skills/contexts.test.ts` the aggregation.

`nlu-corpus-fr.md` (repo root) is the router's **evaluation set** *and* its training data:
a line is an utterance plus the intent it should match, and the trainer skips the `⛔`
ones. Improving the corpus improves the router — and `mine.ts` is how the real utterances
that still miss get found.




