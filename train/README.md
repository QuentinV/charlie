# Router training (FunctionGemma-270M)

**A build tool, not a service.** Nothing here runs in Docker, nothing is imported
by `nodejs-apis`: it turns the corpus into a GGUF you drop into `llm/models/`,
exactly like `vision-feed/train_gestures.py` does for the gesture model.

```
train/
├── dataset/              # generated, gitignored (`yarn router-dataset`)
│   ├── train.jsonl       # prompt → target
│   ├── tools.json        # the exact tool declarations the model must see
│   ├── system.txt        # the static instruction block (inference sends it too)
│   ├── eval.jsonl        # the held-out matrix (63 cases)
│   └── manifest.json     # counts per action, seed, tools hash
├── Dockerfile            # GPU training image (~5 GB CUDA base)
├── docker-compose.yml    # `train` (GPU) + `check` (no GPU) services
├── train.sh              # one command: corpus, then train (Linux/macOS/Git Bash)
├── train.ps1             # the same for a Windows PowerShell host
├── train_router.py       # LoRA + merge + the quantize commands
└── README.md
```

## 1. Generate the corpus

```bash
cd nodejs-apis
yarn router-dataset
```

The corpus is **generated from the TypeScript sources**, never hand-edited:

| Source | What it gives |
| ------ | ------------- |
| `ai/nlu/intents.yml` | the utterance vocabulary the rule NLU accumulated (triggers, device synonyms, nuance words, plurals) |
| `ai/router/schema.ts` | the 17 actions, their enums, and the dialect the target is written in |
| `ai/router/matrix.ts` | the **held-out** evaluation set (written to `eval.jsonl`, never trained on) |

`ai/router/dataset.ts` composes the sentences, adds one realistic ASR defect to a
quarter of them (accents dropped, apostrophes lost — **never a digit**, because
the guards require a timer's number to be in the sentence), and renders the
target with `renderTarget()`, the mirror of `parse.ts`.

Two invariants make the corpus trustworthy, and both are checked on every
`yarn test` run — no GPU needed:

1. **every target round-trips** through `parseFunctionCalls` (the corpus cannot
   contain a call the parser cannot read);
2. **every row is accepted by `guards.ts` with the trained arguments intact**
   (`dataset.test.ts`) — a row the guards would refuse teaches the model to
   answer nothing.

## 2. Train

### In Docker (one command, needs a GPU)

```bash
./train/train.sh                # Linux / macOS / Git Bash
.\train\train.ps1               # Windows (PowerShell)
```

Both take the same arguments:

```bash
./train/train.sh --check        # validate the prompt — no GPU, no torch install
./train/train.sh --epochs 4     # anything after is passed to the script
```

`train/docker-compose.yml` is **separate from the deployment composes** on
purpose: a normal deployment never needs a ~5 GB CUDA image.

* `train` reserves all NVIDIA GPUs; `check` reserves none, so the smoke test runs
  on any machine (that is the step that catches a broken corpus before a run is
  paid for). Note that a GPU-less service cannot *see* the card: to validate the
  GPU too, ask the training service for the check —
  `docker compose -f train/docker-compose.yml run --rm --build train --check`.
* **A kernel mismatch is reported in ~30 s, not hours in.** An RTX 50xx is compute
  capability `sm_120`, and a wheel built for `sm_90` fails every CUDA op with
  *"no kernel image is available for execution on the device"* — an error that
  surfaces from deep inside peft, where it reads like anything but a wheel
  problem. The script prints the device, its capability and the kernels the build
  carries, and refuses to start when the two don't meet (as does the image build).
* **The image asserts its own version pair at build time** (`torch >= 2.6` with
  `transformers` 4.57): a mismatched stack makes `transformers` ignore torch and
  fail much later with `NameError: name 'nn' is not defined`, which reads like a
  model bug. Both scripts pass `--build`, so the image can never lag behind the
  Dockerfile — from the raw compose instead:
  `docker compose -f train/docker-compose.yml run --rm --build train`.
* The corpus is generated on the **host** (the Node toolchain and the schema live
  there) and mounted **read-only** — a run cannot edit the data it is judged on.
* `train/out/` receives the adapter and the merged model; the Hugging Face cache
  lives in a named volume, so the 540 MB checkpoint downloads exactly once.
* Without a shell at all: `yarn router-dataset` in `nodejs-apis`, then
  `docker compose -f train/docker-compose.yml run --rm --build train`.

### Without Docker

```bash
python -m venv .venv && . .venv/bin/activate     # Linux/macOS
# torch >= 2.6 and transformers < 5 as a PAIR: the cu121 wheels stop at torch
# 2.5.1, and a transformers that refuses the installed torch runs in
# "tokenizers only" mode and dies later with `NameError: name 'nn' is not defined`.
pip install torch "transformers>=4.57,<5" "peft>=0.13,<1" "datasets>=3,<4" accelerate
python train_router.py --check                    # no GPU: prints a rendered example
python train_router.py                            # LoRA, ~15 min on a small GPU
```

`--check` is the smoke test: it verifies the corpus, the tool declarations and the
rendered prompt **without training**, so a broken dataset is caught before a run is
paid for. It asserts that

* the chat template really rendered **all 17 declarations** into the prompt (if it
  didn't, the training text would differ from the runtime one);
* the target is a complete turn (`<start_function_call>…<end_of_turn>`);
* and it prints the **sequence length the corpus needs**: median ~1.8k tokens,
  longest ~1.8k, almost all of it the tool declarations — hence the
  `--max-length 2048` default (a longer example fails the run instead of being
  truncated silently).

If it *warns* that the system block is missing, this template ignores the
`system` role — so the instructions aren't reaching the model in production
either. Training stays faithful (inference sends the same message), and the
warning names the fix: prepend them in `window.ts#renderUserTurn` instead.

The script trains on the assistant tokens only, masks everything before
`<start_function_call>`, and (unlike the stock model) teaches the turn to **close
with `<end_of_turn>`** — which is what makes several calls per turn possible
again (`router.ts#STOP_AFTER_CALL`).

## 3. Export and deploy

```bash
# merge the adapter, then convert to GGUF (llama.cpp checkout required)
python llama.cpp/convert_hf_to_gguf.py merged/ --outtype q8_0 --outfile functiongemma-270m-it-router-Q8_0.gguf
```

Drop the result in `llm/models/functiongemma-270m-it-router/` and declare it:

* `MODELS` (in `llm/Dockerfile` **and** the compose defaults) gets
  `functiongemma-270m-it-router=<hf-repo>/<file.gguf>`, or the folder is simply
  present (`llm/entrypoint.sh` skips a file it already has);
* `llm/presets/charlie.ini` gets a `[functiongemma-270m-it-router]` section — the
  entrypoint **validates** section names against `MODELS`, and a section for a
  model that is not declared makes it drop the whole preset file;
* `LLM_ROUTER_MODEL` (or the `router.model` setting) names the new folder.

## 4. Prove it

```bash
yarn router-probe --min 0.9
```

The probe is the gate: it runs the **production** decision path (same window,
same prompt, same parser, same guards) minus dispatch, and reports full match,
action-only match, warm latency and the KV-cache ratio.

Measured on the **stock** model (`router_plan.md`): 4.9 % full match, 6.6 %
action-only, 455 ms warm — the reason this corpus exists.

## Out of memory

Two different walls, in this order — the traceback says which one you hit. **The
defaults are sized for an 8 GB card (7.5 GiB usable, RTX 5060-class, ~0.2 GiB of
non-PyTorch overhead)**: they fit with roughly 5 GiB to spare, and every number
below was validated against a real OOM on that card.

**1. The logits (`modeling_gemma3.py` → `lm_head`).** Logits are
`batch × sequence × vocabulary`, and this vocabulary is 262 144 words:

| | logits |
|---|---|
| batch 8 × 1879 tokens × 262 144 × 2 B | **≈ 7.3 GiB** (the first OOM) |
| batch 8 × 39 kept positions (the answer) × 262 144 × 2 B | **≈ 116 MiB** |

The script asks for `logits_to_keep` — the answer's positions only
(`AnswerLogitsTrainer`) — which is also why it is much faster: the `lm_head`
matmul shrinks by the same factor. Because the model shifts logits and labels
*internally*, the labels are sliced to the same window too, and the script
**proves that alignment before training**: one example through the full and the
sliced path, refusing to start if the two losses differ (an off-by-one there would
train on shifted targets with a perfectly healthy loss curve). Measured:
`3.6891` vs `3.6891`.

**2. The activations (inside a decoder MLP).** Once the logits are small,
`batch × 1879 tokens × 18 layers` is what fills an 8 GB card — ~6.5 GiB at batch
8. **Gradient checkpointing is therefore on by default** (~25 % more compute,
recomputing instead of storing; `model.enable_input_require_grads()` is what makes
it work through LoRA).

If it still runs out, in order:

1. `--batch 4` (then `--batch 2`, `--batch 1`), with `--grad-accum 4` to keep an
   effective batch of 8: memory scales with `--batch`, the gradient with the
   product;
2. `--no-grad-checkpoint` is the opposite lever — *only* with a small batch, since
   it multiplies activations by ~6;
3. `PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True` (already set in the image);
4. `--no-logits-slice --batch 2` if the alignment check ever fails.

One practical note: if the `charlie-llm` container shares this GPU, **stop it
first** (`docker compose stop llm`) — a loaded chat or vision model holds its
VRAM for as long as it is warm, and the training run would be fighting it. The
0.21 GiB of non-PyTorch memory in the OOM message above is how you tell: if it
says several GiB, something else is on the card.

The trainer is `transformers.Trainer` with a collator written here, not trl's
`SFTTrainer`: the script tokenizes, masks and packs on its own anyway, and trl
computes an entropy metric that multiplies the logits by the *full* attention
mask — which the answer-only logits cannot align with. One library less deciding
anything about the training loop.

Gradient checkpointing is deliberately *not* enabled: for a 270M model the
activations are not the problem (the logits were), and it would add a peft
interaction (`enable_input_require_grads`) for no gain here.

## Notes

* The dataset is deterministic: the same sources regenerate the same bytes, so a
  diff in `train.jsonl` means a real change in the vocabulary, the schema or the
  matrix.
* No log harvesting: this deployment is local, so every utterance comes from
  `intents.yml` + the action table + the matrix, plus synthetic rooms/devices.
* `google/functiongemma-270m-it` is gated on Hugging Face; `unsloth/functiongemma-270m-it`
  is the ungated mirror the script uses by default.