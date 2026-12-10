# Action router — one 270M model instead of the NLU (plan & status)

Replaces the rule-based NLU (`ai/nlu`) **and** the agentic tool loop with a single
fine-tuned **FunctionGemma-270M** that answers every French utterance with tool
calls. Goal: a small brain that is fast enough on a 2015 2-core Intel/AMD CPU and
better than the rules — with one tool (`ask_llm`) keeping the deep-thinking
fallback that is gated by `flow.agentic.enabled`.

## Decisions taken

| # | Decision |
| - | -------- |
| 1 | `ask_llm` keeps the existing MCP tool loop of `ai/llm.ts#chat` unchanged (it is the safety net, and it is already gated). |
| 2 | **Several calls per turn** are supported and executed in emitted order ("un minuteur de 10 min et baisse la lumière" = two calls). |
| 3 | The NLU is **deleted** (no rule fallback): the model is local, so there is no cloud dependency to fall back from. Deletion happens in P6, after the gate — until then it is the only thing that can act. |
| 5 | The "browsing" recipe grid on screen is out of scope for now: **the engine first**. |
| 6 | `complete_step` **does not skip ahead** (today's `cookProgress` behaviour): only the step on screen or the next one may be claimed (`guards.ts`). The TODO's jump-ahead matrix is therefore not taught. |

Quant: **`Q4_K_M`** is the shipped one (~170 MB). Most of the 268 M parameters are
the 262 144-token vocabulary, so a generated token reads most of the file: on a
2-core CPU the decision is bandwidth-bound, and Q4_K_M removes ~40 % of that
traffic against Q8_0. Q8_0 stays the quality reference — swap one model id in
`LLM_MODELS` to compare on the eval set.

## Verified constraints (they shape the code)

* llama.cpp has **no native handler** for FunctionGemma's dialect (its native
  formats are Llama 3.x, Hermes, Functionary, Qwen 2.5, Mistral Nemo,
  Firefunction, Command-R, DeepSeek, GPT-OSS) → it falls to *Generic*, and the
  answer is **not JSON**: `<start_function_call>call:NAME{key:<escape>value<escape>}<end_function_call>`.
  Hence `parse.ts` reads `content`, never `tool_calls`.
* **Prefill is the cost, not the context.** 18 layers, 1 KV head (MQA), 8 of 18
  layers sliding-window at 512 → a 2048 context is ~20 MB. But an uncached
  ~800-token tool schema is several seconds on 2 physical cores, so the static
  prefix is byte-identical on every request (KV cache reuse) and is warmed at
  boot (`warmRouter()`).
* The model **never writes prose** the user hears: answers come from the actions'
  `t()` templates. Only `ask_llm` produces text, and that is the 4B.
* A fine-tuned GGUF must be declared in `MODELS`: the entrypoint validates
  `presets/charlie.ini` sections against it, and an unknown section makes it drop
  the **whole** preset file (every model falls back to native context).

## Phases

| Phase | Content | Gate |
| ----- | ------- | ---- |
| **P0 ✅** | `ai/router/`: `schema` (17 actions, one table — `wait` excluded, it blocks), `window` (state window + memory hint), `parse` (the dialect), `guards` (evidence + containment + coercion), `dispatch` (→ the existing executors), `router` (call, guards, log, `warmRouter`). Settings `router.enabled` / `router.mode` / `router.model`. Model declared in `MODELS`, preset section, `MODELS_MAX` 3→4, prompt warmed at boot. | `npx jest src/ai src/tools src/skills src/devices` |
| **P1 ✅ mesuré** | **Verdict du modèle stock : inutilisable en zéro-shot — le fine-tune est confirmé nécessaire.** Mesures (63 cas, container réel) : **4.9 %** pleine correspondance, **6.6 %** action seule, **455 ms** médian après le correctif de stop (3108 ms avant), **99 %** du prompt servi par le KV cache. Ce qui a été appris : (1) FunctionGemma **ne ferme jamais son tour** après un appel (il attend un `<start_function_response>`) → sans `stop: ['<end_function_call>']` il répète le même appel jusqu'à `max_tokens` (15 `none{}`, ×5 de latence) ; (2) il **copie la fenêtre dans les arguments** (`play_music{query:"memoir:last-speaker"}`) et **invente des noms** (`light_mode`, `list_courses`, `thermostat`) que les guards refusent proprement ; (3) il répond parfois en prose ("I cannot assist…") — sa persona de base ; (4) **3 outils routent bien mieux que 17** en zéro-shot (4/8 contre 2/8) ; (5) le KV `q8_0` global rend les réponses **non déterministes** d'un run à l'autre → `f16` pour ce modèle dans le preset. | `yarn router-probe --min 0.9` (à repasser après le LoRA) |
| **P2 ✅** | Corpus **généré** (`ai/router/dataset.ts`, `yarn router-dataset`) : 1208 lignes, les 17 actions, déterministe (PRNG semé). Sources : `intents.yml` (vocabulaire), `schema.ts` (grammaire des cibles), `matrix.ts` (eval **tenue à part**, 63 cas). Deux invariants vérifiés à chaque `yarn test`, **sans GPU** : chaque cible refait le tour `parse` → `guards` (`dataset.test.ts`), et les arguments coercés sont identiques à ceux entraînés. Outils : `train/README.md` (procédure + déploiement du GGUF) et `train/train_router.py` (LoRA, `--check` sans torch, masque le prompt, cible terminée par `<end_of_turn>`). Cibles issues de P1 : terminer le tour, aucun nom d'outil inventé, ne pas recopier la fenêtre. | `npx jest src/ai/router` (74 tests) |
| **P3** (en cours) | Trois itérations de build/run, chacune corrigée : (1) **`torch`/`transformers`** — `transformers` 4.57 exige `torch >= 2.6` mais l'index cu121 s'arrête à 2.5.1 → torch désactivé dans transformers et `NameError: nn` ; (2) **longueur** — le plus long exemple fait 1879 tokens (dont ~1500 de déclarations) → `--max-length 2048` ; (3) **fidélité** — l'entraînement n'envoyait qu'un message `user` alors que `router.ts` envoie `[system][user]` → `system.txt` exporté et les deux mêmes messages envoyés ; (4) **Blackwell** — RTX 5060 = `sm_120`, absent des builds cu126 (sm_90 max) → base **CUDA 12.8.1** + index **cu128** (`torch 2.7.1+cu128`), torch installé **seul** depuis cet index pour que le wheel PyPI (autre build CUDA) ne gagne pas le resolve, et `device_report()` refuse de démarrer si les kernels du build ne couvrent pas la carte. **OOM (7.14 GiB au premier pas)** — le `lm_head` projette sur toute la séquence : `batch × 1879 tokens × 262144` ≈ 7.3 GiB de logits ; `AnswerLogitsTrainer` passe `logits_to_keep` pour ne garder que les positions de la réponse (~112 MiB), **et découpe les labels sur la même fenêtre** car le modèle décale logits/labels en interne — un décalage d'une position entraînerait sur des cibles décalées avec une courbe de loss parfaitement normale ; `verify_logits_slicing()` compare les deux loss sur un exemple et refuse de démarrer si elles diffèrent (mesuré : 3.6891 vs 3.6891 ✓). **Plus de trl** — son `compute_loss` calcule une métrique d'entropie qui multiplie les logits (découpés, 39) par l'`attention_mask` complet (1829) → `RuntimeError` ; le trainer est donc `transformers.Trainer` + un collateur écrit ici (padding des labels à -100, `remove_unused_columns=False` obligatoire avec peft sinon `Trainer` élague input_ids/labels/attention_mask). `--check` vérifie aussi que le template rend bien les 17 déclarations et affiche la longueur de séquence. **Deuxième mur mémoire** : une fois les logits réduits, ce sont les **activations** qui remplissent la carte (`batch × 1879 tokens × 18 couches` ≈ 6.5 GiB, OOM dans un MLP de décodeur) → **gradient checkpointing activé par défaut** (`gradient_checkpointing_kwargs={"use_reentrant": False}` + `enable_input_require_grads()`, la recette qui fonctionne à travers un adaptateur LoRA ; `--no-grad-checkpoint` pour l'inverse). Reste : LoRA → merge → `convert_hf_to_gguf.py --outtype q8_0` (**vérifier que les tokens spéciaux d'appel survivent**). | `yarn router-probe --min 0.9` |
| P4 | Shadow: router runs next to the NLU, logs only (`router.mode = shadow`). | a week of disagreements, nothing user-visible changes |
| P5 | Active behind `router.enabled`, NLU as fallback, `listen.ts` sends `{c:'feedback'}` **before** awaiting the answer (perceived latency). | backend gate + a real kitchen |
| P6 | Delete `ai/nlu/intents.yml` (keep `utils.ts#normalizeAndSplit` / `synFillingWords`, used by device and shopping resolution), trim the MCP tools the router now covers. | — |

## Residue to keep in mind

* `device_function` is the only dynamic surface in the schema (a gateway key, a
  provider function): its arguments stay free text and `ask_llm` remains the way
  out for anything multi-step. A fine-tuned schema and user-installed plugins are
  fundamentally incompatible — that boundary is deliberate.
* Memory becomes a first-class input: the window carries a one-line hint (last
  device, preferences, one fact) so an **empty slot** can mean "use what you
  know" — "éteins-la" resolves without an LLM. The full `renderMemory()` block
  stays for `ask_llm`.