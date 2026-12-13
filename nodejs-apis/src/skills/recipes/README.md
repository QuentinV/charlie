# Charlie — recipes skill (cooking)

One cooking library for the house, filled from **Marmiton** and read like a
scanned recipe.

```
GET /api/recipes/search?q=poulet   ──▶ search page (cards: title, url, rating)
                                        │  ranked: value, then #reviews
                                        ▼
POST /api/recipes/import {url}     ──▶ recipe page → schema.org/Recipe JSON-LD
                                        │  parse.ts: titles, yields, ISO times,
                                        │  ingredient lines, steps, rating
                                        ▼
                                   recipes collection (upsert by `marmiton:16969`)
                                        │
                                        ├─ GET    /api/recipes        the library
                                        ├─ PUT    /api/recipes/:id    an edit (keeps provenance)
                                        ├─ GET    /api/recipes/:id/image   the household's photo
                                        ├─ DELETE /api/recipes/:id
                                        └─ POST   /api/recipes/:id/actions/add-to-shopping
```

## Where the pieces live

| File | Responsibility |
| --- | --- |
| `recipe.ts` | the shared domain: unit vocabulary (`RECIPE_UNITS` + the household's), `recipeUnitLabel`, `summarizeRecipe`, `addRecipeIngredients` |
| `draft.ts` | **pure** validation of a hand-written recipe (`normalizeRecipeDraft`) and of its photo (`normalizeRecipeImage`): the shape `Recipe` declares, a JPEG/PNG/WebP data URL under the cap |
| `parse.ts` | **pure** parsing of a page: JSON-LD, title suffix, yields, ISO-8601 times, ingredient lines, search cards, ranking, `spokenRecipeQuery` |
| `marmiton.ts` | the only site-aware file: `searchMarmiton` / `fetchMarmitonRecipe`, throttle, cache, test seam |
| `store.ts` | the `recipes` collection (upsert by `sourceKey`, folds, search, title lookup, the photo's `$unset`) |
| `index.ts` | the public API every caller uses (REST, agent, voice) |
| `api.ts` | the REST table |

`vision/modules/recipe.ts` imports the same vocabulary and supplies
`RECIPE_SCHEMA`/`RECIPE_PROMPT`: a scanned recipe and an imported page produce
the **same `Recipe`** (`types.ts`), so `components/RecipeBody` draws both.

## What is a fact, and what is a rule

- The recipe comes from the page's `schema.org/Recipe` JSON-LD — a standard
  published for machines. Nothing is scraped twice.
- Only the **search cards** are site-specific markup (`parseSearchCards`); the
  page's own JSON-LD `ItemList` is **not** the result list (a nonsense query
  returns unrelated entries — see `__tests__/fixtures/README.md`).
- Every title carries ` : la meilleure recette`; the suffix is stripped so the
  library dedupes on the recipe, not on the site's SEO copy.
- A unit is kept only when a positive quantity backs it, and only from the
  household vocabulary (`sel`, `1 bouquet garni` → no unit). A parenthesised
  precision becomes `ingredient.note`.
- **The spoken name** is matched in **tiers**, best first: the folded title
  itself, then a prefix, then a substring **in either direction** (a voice says
  too much: "la recette du gratin dauphinois de ma grand-mère"), then the same
  words in another order ("basquaise de poulet") — and only then Fuse, because
  none of the four is a typo and Fuse is the only one that is. Its two distances
  are measured and documented in `store.ts`: **acting** needs ≤ 0.2 (a slip of
  the transcriber, "gratin dauphinoit"), and up to **0.6** — the value
  `tools/actions/impl/devices.ts` proposes device names with — the match is only
  **offered** ("Tu veux dire « X » ?", the ordinary `pending` question), because
  starting the wrong dish opens a session, publishes a step and starts timers.
  Wider is *worse*, not better: at 0.7 "ratatouille" scores 0.73 and "chocolat"
  0.72, so the two long needles are answered by a deterministic tier and never by
  a looser Fuse. A voice search reads the **library before the site**, and still
  never saves anything by itself.
- **Rating**: the value and the number of reviews are stored. Ranking is
  `value` then `count`, and a card with **fewer than `MIN_RATED_COUNT` (5)
  reviews is not chosen** — a sponsored 5/5 on 2 avis is not a recipe to cook
  from. `{query}` imports therefore take `index 0` of that ranking, which is what
  "prends la meilleure recette de poulet basquaise" means.
- One shape, one merge: `addRecipeIngredients` uses the shopping list's
  `foldName` + `mergeItems`, so "3 gousses d'ail" completes a line already asked
  for instead of duplicating it.

## The household's own photo

A recipe may have a picture of its own, so a hand-written dish looks like an
imported one and an imported one can be corrected. It is a `data:` URL on the
document (`RecipeRecord.imageData`), resized **in the browser**
(`components/Recipes/resize.js`: the longest side comes down, then the JPEG
quality, until the picture fits ~55 kB) and posted **beside** the recipe:

```
POST /api/recipes  {recipe: {…}, imageData: "data:image/jpeg;base64,…"}
```

| What the client sends | What happens |
| --- | --- |
| `imageData` absent | the stored photo is **kept** (the tab only sends the field when the photo was touched, so editing a title never carries a picture with it) |
| `imageData: null` | it is **removed** (`$unset` — `$set` cannot delete a field), and an imported recipe shows its page's picture again |
| `imageData: "data:…"` | it is **replaced** |

- **The envelope, never `Recipe`**: `normalizeRecipeImage` (`draft.ts`) is the only
  door — JPEG/PNG/WebP (a closed set; an SVG is not a photo), ≤ 300 kB, stored as
  the canonical data URL `ai/image.ts` decodes and the route serves. A payload
  carrying megabytes *inside* the domain object would be a payload the vision
  module, the agent and the voice all have to carry too.
- **Never in a response either**: `publicRecipe` strips it and answers `photoUrl`
  (`GET /api/recipes/:id/image`), so `GET /api/recipes?limit=50` keeps the same
  size whether or not the household photographed its dishes. `imageUrl` keeps its
  own meaning — the **page's** picture — and a UI draws `photoUrl ?? imageUrl`.
- **Mongo, not disk**: rule 15 keeps *scanned documents* on disk (megabytes, and
  they need rotation); a 50 kB recipe photo is far below the 16 MB document limit
  and travels with the record it belongs to — no second store, no orphan files, no
  rotation to get wrong.
- The body limit of the two writing routes is **scoped** to the recipes paths and
  derived from the cap above (`restapi-setup..ts`), because the global 100 kB
  parser would answer 413 before any route ran.

## Network policy

| Rule | Why |
| --- | --- |
| `/recettes/recherche.aspx?aqt=…` only, **never** `?page=` | `robots.txt` disallows `/recettes/recherche.aspx?page=` and `?aqt=*page*`; recipe pages themselves are allowed |
| ≥ 1 s between requests, 10 s deadline, identifying UA | politeness, and a hung request must not hold the tab |
| search cached 10 min, pages 24 h, in-flight shared | the same click twice is one request (as in `skills/weather`) |
| `sourceUrl` stored with every record | attribution, and a page that moves is one click away |

Only a personal, user-initiated library is intended: no bulk import, no
redistribution of Marmiton content. The search is capped at one page because
pagination is out of bounds for robots, which is why a pasted **URL** import is a
first-class path.

## Adding another site

Write another adapter exposing the same two calls (`search(query)` →
`RecipeCandidate[]`, `fetch(url)` → `ParsedRecipePage`) and give it a
`sourceKey` prefix (`source: id`). Parsing already lives in `parse.ts` whenever
the site publishes JSON-LD; nothing else changes — no route, no panel, no tool.

## Settings

**None.** The skill is always on: it adds no background work (nothing is fetched
until somebody searches or imports), so there is nothing to switch off.

## Tests

```
npx jest src/skills/recipes
```

`parse.test.ts` runs on the **captured** pages in `__tests__/fixtures/`
(provenance in its `README.md`), `marmiton.test.ts` on a stubbed `fetch` (the URL
shape, the cache, the refusal paths), `store.test.ts` on an in-memory Mongo
(upsert, folds, ordering, title lookup, the photo's `$set`/`$unset`),
`manual.test.ts` on the composition (identity, the photo's three states) and
`photo.test.ts` on the REST contract (the envelope, no bytes in a payload, the
image route). `vision/__tests__/recipe.test.ts` stays green unchanged: that is the
proof the moved recipe shape is the same one.