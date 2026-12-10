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
import inspect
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
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from transformers.utils import is_torch_available
    from trl import SFTConfig, SFTTrainer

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

    trainer = SFTTrainer(
        model=model,
        train_dataset=dataset,
        args=SFTConfig(
            output_dir=str(HERE / "out"),
            num_train_epochs=args.epochs,
            per_device_train_batch_size=args.batch,
            gradient_accumulation_steps=1,
            learning_rate=args.lr,
            lr_scheduler_type="cosine",
            warmup_ratio=0.03,
            logging_steps=10,
            save_strategy="no",
            max_length=args.max_length,
            packing=False,
        ),
        # trl renamed this argument (`tokenizer` → `processing_class`); accept
        # whichever the pinned version declares instead of pinning trl exactly.
        **(
            {"processing_class": tokenizer}
            if "processing_class" in inspect.signature(SFTTrainer.__init__).parameters
            else {"tokenizer": tokenizer}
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