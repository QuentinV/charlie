#!/usr/bin/env python3
"""LoRA fine-tune of FunctionGemma-270M into Charlie's action router.

A **build tool**, never a service: it reads the generated corpus
(`train/dataset/`, see `README.md`), trains on the assistant tokens only, and
prints the commands that turn the adapter into the GGUF the LLM container
serves.

    python train_router.py --check      # no GPU: verify the corpus + prompt
    python train_router.py              # the LoRA run (needs a GPU + torch)

Why this shape rather than a generic SFT script:

* the **tool declarations come from `tools.json`**, which `yarn router-dataset`
  exported from `schema.ts` — so the prompt the model trains on is byte-identical
  to the one `router.ts` sends at runtime (same declarations, same order, same
  cached prefix);
* the target is trained **with its `<end_of_turn>`**: the stock model never
  closes a tool-calling turn, which is what made it repeat the same call until
  `max_tokens` (measured: 1665 ms and 15 duplicate calls, against 406 ms once the
  answer is stopped — see `router_plan.md`);
* loss is computed on the answer only, so the model is not trained to reproduce
  the window.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATASET = HERE / "dataset"

BASE_MODEL = "unsloth/functiongemma-270m-it"  # ungated mirror (google's is gated)
DEFAULT_EPOCHS = 3
DEFAULT_LR = 2e-4
LORA_R = 32
LORA_ALPHA = 64


def load_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        sys.exit(f"{path} is missing — run `yarn router-dataset` in nodejs-apis first")
    with path.open(encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def load_tools() -> list[dict]:
    path = DATASET / "tools.json"
    if not path.exists():
        sys.exit(f"{path} is missing — run `yarn router-dataset` in nodejs-apis")
    return json.loads(path.read_text(encoding="utf-8"))


def device_report() -> None:
    """One line about the GPU, and a hard stop if torch has no kernels for it.

    Runs before anything expensive: a Blackwell card (RTX 50xx, compute capability
    **sm_120**) on a wheel built for sm_90 fails every CUDA op with "no kernel
    image is available for execution on the device" — and the error surfaces from
    deep inside the library that first touches the device (peft, during the
    adapter cast), which reads like anything but a wheel problem. Measured: a
    500-line traceback, hours into a build cycle.
    """
    import torch

    if not torch.cuda.is_available():
        print("device     : no CUDA device visible — this run would take hours on a CPU")
        return

    name = torch.cuda.get_device_name(0)
    major, minor = torch.cuda.get_device_capability(0)
    wanted = f"sm_{major}{minor}"
    kernels = torch.cuda.get_arch_list()
    print(f"device     : {name} (compute {wanted}) | kernels {' '.join(kernels) or '(none)'}")

    if kernels and wanted not in kernels:
        sys.exit(
            f"\n{wanted} is not in this torch build's kernels ({', '.join(kernels)}).\n"
            "Every CUDA operation would fail with 'no kernel image is available'.\n"
            "Rebuild the image against a newer CUDA wheel index:\n"
            "  docker compose -f train/docker-compose.yml build \\\n"
            "    --build-arg CUDA_IMAGE=nvidia/cuda:<newer>-runtime-ubuntu22.04 \\\n"
            "    --build-arg TORCH_INDEX=https://download.pytorch.org/whl/<newer>"
        )


def load_system() -> str:
    """The static instruction block, exactly as `router.ts` sends it."""
    path = DATASET / "system.txt"
    if not path.exists():
        sys.exit(
            f"{path} is missing — run `yarn router-dataset` in nodejs-apis again: a "
            "dataset written before the system block was exported would train the "
            "model without the instructions it always receives in production"
        )
    return path.read_text(encoding="utf-8")


def render(
    tokenizer, row: dict, tools: list[dict], system: str
) -> tuple[str, str]:
    """The exact text the model sees, split into (prompt, answer).

    Two messages, in the order `router.ts` sends them: the static instructions,
    then the window + utterance. The prompt is rendered by the **model's own chat
    template** with the tool declarations, which is precisely what llama-server
    does with `--jinja`: the training text and the runtime prompt cannot drift.
    """
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": row["prompt"]},
    ]
    prompt = tokenizer.apply_chat_template(
        messages, tools=tools, tokenize=False, add_generation_prompt=True
    )
    return prompt, row["target"]


def check(data: list[dict], tools: list[dict], system: str, model: str) -> None:
    """The fidelity gate: verify the corpus and what the template really renders.

    No GPU and no model weights — the tokenizer is enough, which is what makes
    this the cheap check to run before paying for a training run. It exists
    because the same class of mistake has bitten twice already: a torch that
    `transformers` refused, and a prompt the template renders differently from
    what the runtime sends.
    """
    from statistics import median

    from transformers import AutoTokenizer

    # First, so a GPU/wheel mismatch is reported here instead of hours into a run.
    device_report()

    tokenizer = AutoTokenizer.from_pretrained(model)

    # 1. the rendered prompt really carries the declarations and the instructions
    prompt, target = render(tokenizer, data[0], tools, system)
    names = [tool["function"]["name"] for tool in tools]
    missing = [name for name in names if name not in prompt]
    if missing:
        sys.exit(
            "the chat template did not render these tool declarations: "
            f"{', '.join(missing)} — the training prompt would differ from the "
            "runtime one, which sends `tools` the same way"
        )
    # A short, unaccented substring of the first instruction line. A WARNING and
    # not a failure: whether this template renders `system` is unknown (its body
    # is a Gemma-derived turn structure), and the *training* text is faithful
    # either way — inference sends the same message, so the two stay identical.
    # If it is absent, that is a finding about inference, not about the corpus.
    if "routeur d actions" not in prompt:
        print(
            "WARNING: the rendered prompt does not contain the system instructions.\n"
            "         This template appears to ignore the 'system' role, so the six\n"
            "         instruction lines never reach the model in production either.\n"
            "         Training stays faithful (both sides send the same message).\n"
            "         To actually deliver them: prepend them in\n"
            "         `ai/router/window.ts#renderUserTurn` instead of a system message,\n"
            "         send only the user turn in `router.ts`, then `yarn router-dataset`."
        )
    else:
        print("system     : rendered in the prompt")

    # 2. the target is a complete turn
    if not target.startswith("<start_function_call>") or not target.endswith(
        "<end_of_turn>"
    ):
        sys.exit(f"malformed target: {target!r}")

    # 3. how long a sequence really is (the `--max-length` the run needs)
    lengths = []
    for row in data:
        text, answer = render(tokenizer, row, tools, system)
        lengths.append(len(tokenizer(text + answer, add_special_tokens=False)["input_ids"]))
    longest = max(lengths)
    suggested = 1024
    while suggested < longest:
        suggested *= 2

    print(f"rows       : {len(data)}")
    print(f"tools      : {len(tools)}, all rendered in the prompt")
    print(
        f"sequence   : median {int(median(lengths))} tokens, longest {longest} "
        f"→ use --max-length {suggested}"
    )
    if longest > 2048:
        print(
            "WARNING: the prompt has grown past the router preset's ctx-size "
            "(2048): raise LLAMA_ARG_CTX_SIZE in llm/presets/charlie.ini first"
        )
    print("--- prompt tail ---")
    print(prompt[-1200:])
    print("--- target ---")
    print(target)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="validate without training")
    parser.add_argument("--model", default=BASE_MODEL)
    parser.add_argument("--epochs", type=int, default=DEFAULT_EPOCHS)
    parser.add_argument("--lr", type=float, default=DEFAULT_LR)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument(
        "--grad-accum",
        type=int,
        default=1,
        help="raise this rather than --batch to get a bigger effective batch",
    )
    parser.add_argument(
        "--no-logits-slice",
        action="store_true",
        help="disable the answer-only logits (then use a much smaller --batch)",
    )
    parser.add_argument(
        "--no-grad-checkpoint",
        action="store_true",
        help="disable gradient checkpointing: faster per step, ~6x the activations "
        "(needs --batch 4 or less on an 8 GB card)",
    )
    parser.add_argument(
        "--max-length",
        type=int,
        default=2048,
        help="sequence budget; `--check` prints the value the corpus needs",
    )
    args = parser.parse_args()

    data = load_jsonl(DATASET / "train.jsonl")
    tools = load_tools()
    system = load_system()

    if args.check:
        check(data, tools, system, args.model)
        return

    train(args, data, tools, system)


def train(
    args: argparse.Namespace, data: list[dict], tools: list[dict], system: str
) -> None:
    """The LoRA run (needs a GPU: torch is imported here, not at module level)."""
    import torch
    from datasets import Dataset
    from peft import LoraConfig, get_peft_model
    from transformers import (
        AutoModelForCausalLM,
        AutoTokenizer,
        Trainer,
        TrainingArguments,
    )
    from transformers.utils import is_torch_available

    class AnswerLogitsTrainer(Trainer):
        """`transformers.Trainer` that asks the model for the answer's logits only.

        Gemma3's `lm_head` projects over the **whole** sequence: at batch 8 × 1879
        tokens against a 262 144-word vocabulary that is ~7 GiB of logits, which
        is what OOMs an 8 GB card before the first step completes (measured:
        `Tried to allocate 7.14 GiB`). `logits_to_keep` slices to the last N
        positions — and since the corpus puts the answer last behind `-100`
        labels, those are exactly the graded tokens. The lm_head matmul shrinks by
        the same factor (~67× here), so this is a speed-up too, not just a memory
        fix.

        **The labels are sliced to the same window**, and that is not optional:
        the model shifts logits and labels *internally* (`logits[..., :-1]` against
        `labels[..., 1:]`), so a full-length label tensor against a sliced logit
        tensor would compare position *i* with position *i+1* of a different
        origin — a model that trains with a falling loss on shifted targets.
        `verify_logits_slicing()` below proves the alignment on a real example
        before the run starts.

        This subclasses `transformers.Trainer`, not trl's `SFTTrainer`: the script
        already tokenizes, masks and packs by hand, and trl turned out to own
        decisions this memory fix depends on — it computes an entropy metric that
        multiplies the (now sliced) logits by the *full* attention mask, which
        cannot align. One less library in the path of the training loop.
        """

        def __init__(self, *init_args, logits_to_keep: int = 0, **init_kwargs):
            super().__init__(*init_args, **init_kwargs)
            self.logits_to_keep = logits_to_keep

        def compute_loss(self, model, inputs, return_outputs=False, **kwargs):
            keep = self.logits_to_keep
            if keep > 0:
                labels = inputs.get("labels")
                if labels is not None and labels.shape[-1] > keep:
                    inputs = {**inputs, "labels": labels[..., -keep:]}
                inputs = {**inputs, "logits_to_keep": keep}
            return super().compute_loss(
                model, inputs, return_outputs=return_outputs, **kwargs
            )

    # The stack must agree before anything expensive happens. A `transformers`
    # that refuses the installed torch runs in "tokenizers only" mode and fails
    # later with something that looks like a model bug (`NameError: nn`), which
    # is exactly how the first build of this image behaved.
    print(f"torch {torch.__version__} | cuda {torch.version.cuda} | transformers-visible {is_torch_available()}")
    if not is_torch_available():
        sys.exit(
            "transformers cannot use the installed torch — the versions disagree "
            "(see train/Dockerfile: torch >= 2.6 with transformers 4.57+)"
        )
    device_report()

    tokenizer = AutoTokenizer.from_pretrained(args.model)

    def to_example(row: dict) -> dict:
        prompt, target = render(tokenizer, row, tools, system)
        prompt_ids = tokenizer(prompt, add_special_tokens=False)["input_ids"]
        answer_ids = tokenizer(target, add_special_tokens=False)["input_ids"]
        # -100 masks the prompt: only the answer is learned.
        return {
            "input_ids": prompt_ids + answer_ids,
            "labels": [-100] * len(prompt_ids) + answer_ids,
            "attention_mask": [1] * (len(prompt_ids) + len(answer_ids)),
        }

    dataset = Dataset.from_list([to_example(row) for row in data])
    longest = max(len(example["input_ids"]) for example in dataset)
    print(f"{len(dataset)} examples, longest {longest} tokens")
    if longest > args.max_length:
        sys.exit(
            f"an example is {longest} tokens, above --max-length {args.max_length}: "
            "raise it or the answer gets truncated"
        )

    # How many positions the model must produce logits for: the graded tokens are
    # the last N, behind the -100 mask, so keeping N + a small margin is lossless.
    # One extra position is the strict minimum (the causal shift eats it).
    keep = (
        0
        if args.no_logits_slice
        else max(
            sum(1 for label in example["labels"] if label != -100)
            for example in dataset
        )
        + 4
    )
    full_logits = args.batch * longest * len(tokenizer) * 2 / 1024**3
    print(
        f"memory     : batch {args.batch} × {longest} tokens, logits_to_keep "
        f"{keep or 'off'}, gradient checkpointing "
        f"{'off' if args.no_grad_checkpoint else 'on'} "
        f"(the whole sequence would be ~{full_logits:.1f} GiB of logits)"
    )

    def collate(features: list[dict]) -> dict:
        """Right-pad one batch: ids with the pad id, labels with -100, mask with 0.

        Written here rather than borrowed, because both details are load-bearing:
        a library that pads `labels` with the tokenizer's pad id would train the
        model to emit padding as an answer, and the padded tail is precisely what
        `logits_to_keep` slices away.
        """
        width = max(len(feature["input_ids"]) for feature in features)

        def pad(rows: list[list[int]], value: int):
            return torch.tensor([row + [value] * (width - len(row)) for row in rows])

        return {
            "input_ids": pad(
                [feature["input_ids"] for feature in features],
                tokenizer.pad_token_id or 0,
            ),
            "attention_mask": pad(
                [feature["attention_mask"] for feature in features], 0
            ),
            "labels": pad([feature["labels"] for feature in features], -100),
        }

    model = AutoModelForCausalLM.from_pretrained(
        args.model, torch_dtype=torch.bfloat16, device_map="auto"
    )
    # Every linear projection: the wiring a new dialect needs.
    model = get_peft_model(
        model,
        LoraConfig(
            r=LORA_R,
            lora_alpha=LORA_ALPHA,
            lora_dropout=0.0,
            bias="none",
            task_type="CAUSAL_LM",
            target_modules=[
                "q_proj",
                "k_proj",
                "v_proj",
                "o_proj",
                "gate_proj",
                "up_proj",
                "down_proj",
            ],
        ),
    )
    model.print_trainable_parameters()

    # Gradient checkpointing: with the logits sliced away, the activations are
    # what fills an 8 GB card — batch × 1879 tokens × 18 layers, ~6.5 GiB at batch
    # 8 (measured: the run OOMs inside a decoder MLP, not the lm_head). Recomputing
    # them during the backward pass costs ~25 % more compute and removes most of
    # that. `enable_input_require_grads` is what makes it work *through* LoRA: the
    # input embeddings must require gradients, or the recomputed activations have
    # no path back to the adapter.
    model.enable_input_require_grads()
    model.config.use_cache = False  # incompatible with checkpointing

    def verify_logits_slicing() -> None:
        """Prove the sliced path gives the same loss as the full sequence.

        Two forward passes on one example (~2 s). The slicing is what makes an
        8 GB card enough (7 GiB of logits → ~110 MiB) and the lm_head 67× cheaper,
        but it only stays lossless if the labels are sliced to the same window —
        the model shifts logits and labels internally, so a full-length label
        tensor against sliced logits silently compares the wrong pairs, and the
        run would look healthy while learning shifted targets. This is that
        arithmetic checked against reality instead of trusted.
        """
        example = dataset[0]
        device = model.device
        input_ids = torch.tensor([example["input_ids"]], device=device)
        attention_mask = torch.tensor([example["attention_mask"]], device=device)
        labels = torch.tensor([example["labels"]], device=device)

        with torch.no_grad():
            full = model(
                input_ids=input_ids, attention_mask=attention_mask, labels=labels
            ).loss
            sliced = model(
                input_ids=input_ids,
                attention_mask=attention_mask,
                labels=labels[..., -keep:] if labels.shape[-1] > keep else labels,
                logits_to_keep=keep,
            ).loss

        full_value, sliced_value = float(full), float(sliced)
        print(
            f"alignment  : loss over the whole sequence {full_value:.4f} vs the "
            f"answer's logits only {sliced_value:.4f}"
        )
        if abs(full_value - sliced_value) > 0.05:
            sys.exit(
                "the sliced logits do not reproduce the full-sequence loss: the "
                "label window does not line up, so training would learn shifted "
                "targets. Re-run with `--no-logits-slice --batch 2`."
            )

    if keep > 0:
        verify_logits_slicing()

    trainer = AnswerLogitsTrainer(
        model=model,
        data_collator=collate,
        train_dataset=dataset,
        logits_to_keep=keep,
        args=TrainingArguments(
            output_dir=str(HERE / "out"),
            num_train_epochs=args.epochs,
            per_device_train_batch_size=args.batch,
            gradient_accumulation_steps=args.grad_accum,
            learning_rate=args.lr,
            lr_scheduler_type="cosine",
            warmup_ratio=0.03,
            logging_steps=10,
            # The adapter and the merged model are saved explicitly below.
            save_strategy="no",
            # A build tool in a container: no wandb/tensorboard to phone home to.
            report_to="none",
            # See the note above `enable_input_require_grads`: this is what makes
            # `--batch 8` fit on an 8 GB card.
            gradient_checkpointing=not args.no_grad_checkpoint,
            # The non-reentrant variant is the one that works through LoRA
            # adapters (the reentrant path is the source of the classic "none of
            # the inputs have requires_grad=True" failure).
            gradient_checkpointing_kwargs={"use_reentrant": False},
            # REQUIRED with peft: `Trainer` prunes the batch keys against the
            # model's forward signature, and a PeftModel's is `(*args, **kwargs)`
            # — so it would drop input_ids, labels and attention_mask and train on
            # nothing at all.
            remove_unused_columns=False,
        ),
    )
    trainer.train()

    adapter = HERE / "out" / "adapter"
    trainer.save_model(str(adapter))
    tokenizer.save_pretrained(str(adapter))

    merged = HERE / "out" / "merged"
    trainer.model.merge_and_unload().save_pretrained(str(merged))
    tokenizer.save_pretrained(str(merged))

    print(f"\nAdapter: {adapter}")
    print(f"Merged : {merged}")
    print("\nQuantize and deploy (see README):")
    print(
        f"  python llama.cpp/convert_hf_to_gguf.py {merged} --outtype q8_0 "
        f"--outfile functiongemma-270m-it-router-Q8_0.gguf"
    )


if __name__ == "__main__":
    main()