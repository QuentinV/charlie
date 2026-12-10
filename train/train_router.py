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


def render(tokenizer, row: dict, tools: list[dict]) -> tuple[str, str]:
    """The exact text the model sees, split into (prompt, answer).

    The prompt is rendered by the **model's own chat template** with the tool
    declarations, which is precisely what llama-server does with `--jinja`: the
    training text and the runtime prompt cannot drift.
    """
    messages = [{"role": "user", "content": row["prompt"]}]
    prompt = tokenizer.apply_chat_template(
        messages, tools=tools, tokenize=False, add_generation_prompt=True
    )
    return prompt, row["target"]


def check(data: list[dict], tools: list[dict]) -> None:
    """Verify the corpus without loading a model (any machine, no GPU)."""
    from transformers import AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL)
    prompt, target = render(tokenizer, data[0], tools)

    print(f"rows      : {len(data)}")
    print(f"tools     : {len(tools)}")
    print(f"target len: {len(tokenizer(target)['input_ids'])} tokens")
    print("--- prompt (tail) ---")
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
    parser.add_argument("--max-length", type=int, default=1024)
    args = parser.parse_args()

    data = load_jsonl(DATASET / "train.jsonl")
    tools = load_tools()

    if args.check:
        check(data, tools)
        return

    train(args, data, tools)


def train(args: argparse.Namespace, data: list[dict], tools: list[dict]) -> None:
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
    if not torch.cuda.is_available():
        print("WARNING: no CUDA device: this run will take hours on a CPU")

    tokenizer = AutoTokenizer.from_pretrained(args.model)

    def to_example(row: dict) -> dict:
        prompt, target = render(tokenizer, row, tools)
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