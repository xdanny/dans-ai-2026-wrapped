"""Audit the recorded four-prompt experiment offline. Never run model output."""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta
import hashlib
import json
import math
from pathlib import Path
import re

if __package__:
    from .mlx_qwen4_loop import BASES, MAC_PRESETS, sidecar_metadata
    from .reward import SYSTEM, TASKS
else:
    from mlx_qwen4_loop import BASES, MAC_PRESETS, sidecar_metadata
    from reward import SYSTEM, TASKS

MODEL = "unsloth/Qwen4-35B-A3B-MLX-4bit"
REVISION = "a24adf00bacd9ff46c46471bc98c6985fca48b9d"
TOKENIZER = "849378c8db0d4537b7c6731738147378729d8920"
POLICY = "4c5461fefa801e26668e6ebd0f1542f5014ed3c765637e1543b4e471551805be"
MANIFEST = "0b85b7d8e89d335f8e48fd38d8a99bca5ca6be254b70b30513c8fb2423c393de"
# SHA-256 of json.dumps(prompt_token_ids).encode(), from the pinned Qwen encoder.
PROMPTS = {
    "Two bookings": (122, "167a2e200b3c9c126a2fa6f661c3e1ee3752bf3e2223412f5c4e540024870363"),
    "Night shift": (133, "7007f5f18dbbe012d5dd7556d5cc8c45a417000d728b7630c5fb3af4b1b4d1b3"),
    "Packet order": (148, "e4908e93feef8d13703153fb5a6c4b66bc78f5ecaa75b45e67f79ba6da3e0ca1"),
    "A missed tick": (129, "ee468ab75dd5660692521c374b08e3c5a43de4c351755bc16c1b29c053f7112f"),
}
DEFAULT_PATH = Path(__file__).resolve().parents[1] / "policy.json"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def fields(obj, names, context):
    require(isinstance(obj, dict) and set(obj) == set(names.split()), f"{context}: unexpected or missing fields")


def positive(value):
    return type(value) in (int, float) and value > 0 and math.isfinite(value)


def exact(value, expected):
    # JSON's true and 1 compare equal in Python. A recorded test must preserve types.
    return json.dumps(value, sort_keys=True, allow_nan=False) == json.dumps(expected, sort_keys=True, allow_nan=False)


def unique_object(items):
    result = dict(items)
    require(len(items) == len(result), "Duplicate JSON key")
    return result


def read_record(path):
    require(path.stat().st_size <= 1_000_000, "Record exceeds 1 MB")
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_object)


def check_sidecar(folder):
    digest = hashlib.sha256((folder / "loop_adapter_mlx.json").read_bytes()).hexdigest()
    require(digest == MANIFEST, "Expected the published default_t4 manifest")
    meta = sidecar_metadata(folder)
    require(meta["sha256"] == POLICY and meta["T"] == 4 and meta["max_trained_passes"] == 3
            and meta["pi_enabled"] is True, "Wrong T=4 policy")


def check_usage(row, tokens, label):
    usage = row["usage"]
    fields(usage, "prompt_tokens completion_tokens total_tokens prompt_tokens_details", label + " usage")
    count = usage["completion_tokens"]
    require(type(count) is int and 0 < count <= 128, f"{label}: invalid completion length")
    require(row["finish"] == "stop" or (row["finish"] == "length" and count == 128),
            f"{label}: invalid finish reason or length")
    require(exact(usage, {
        "prompt_tokens": tokens, "completion_tokens": count, "total_tokens": tokens + count,
        "prompt_tokens_details": {"cached_tokens": 0},
    }), f"{label}: token counts or cache disagree")

    perf = row["performance"]
    fields(perf, "prompt_tokens completion_tokens cached_tokens prompt_tok_s decode_tok_s "
          "time_to_first_token_s cached_token_fraction prefix_cache_hit_rate peak_metal_gib "
          "peak_process_rss_gib", label + " performance")
    for key, expected in (("prompt_tokens", tokens), ("completion_tokens", count), ("cached_tokens", 0)):
        require(exact(perf[key], expected), f"{label}: inconsistent {key}")
    for key in ("cached_token_fraction", "prefix_cache_hit_rate"):
        require(type(perf[key]) in (int, float) and perf[key] == 0, f"{label}: unexpected prefix caching")
    for key in ("prompt_tok_s", "time_to_first_token_s", "peak_process_rss_gib"):
        require(positive(perf[key]), f"{label}: invalid {key}")
    require(math.isclose(perf["prompt_tok_s"] * perf["time_to_first_token_s"], tokens),
            f"{label}: prompt rate and time disagree")
    require(positive(perf["decode_tok_s"]) if count > 1 else perf["decode_tok_s"] is None,
            f"{label}: invalid decode rate")
    require(perf["peak_metal_gib"] is None or positive(perf["peak_metal_gib"]),
            f"{label}: invalid Metal memory")


def verify(record):
    """Check all paired evidence and return a summary derived from public replies."""
    fields(record, "model revision policy system effort timestamp temperature budget loadSeconds runs", "record")
    require(MAC_PRESETS["unsloth-dynamic"] == record["model"] == MODEL, "Unexpected model")
    require(BASES[MODEL] == record["revision"] == REVISION, "Unexpected model revision")
    require(BASES["Qwen/Qwen4-35B-A3B"] == TOKENIZER, "Unexpected tokenizer revision")
    require(record["policy"] == POLICY, "Wrong T=4 sidecar SHA-256")
    require(record["system"] == SYSTEM, "System prompt changed")
    require(record["effort"] == "off" and exact(record["temperature"], 0) and exact(record["budget"], 128),
            "Decoding settings changed")
    require(isinstance(record["timestamp"], str)
            and datetime.fromisoformat(record["timestamp"].replace("Z", "+00:00")).utcoffset() == timedelta(),
            "Expected a UTC timestamp")
    require(positive(record["loadSeconds"]), "Invalid model load time")
    rows = record["runs"]
    require(tuple(task.name for task in TASKS) == tuple(PROMPTS), "Task set changed")
    require(isinstance(rows, list) and len(rows) == 2 * len(TASKS), "Expected four complete pairs")
    totals = {1: 0, 4: 0}
    wins = losses = 0
    for i, task in enumerate(TASKS):
        tokens, fingerprint = PROMPTS[task.name]
        pair = {}
        for j, depth in enumerate((1, 4) if i % 2 == 0 else (4, 1)):
            label = f"{task.name} T={depth}"
            row = rows[2 * i + j]
            fields(row, "name question passes reply promptTokenSha256 finish usage score performance", label)
            require(row["name"] == task.name and row["question"] == task.question, f"{label}: task changed")
            require(exact(row["passes"], depth), f"{label}: missing pass or unexpected run order")
            require(row["promptTokenSha256"] == fingerprint, f"{label}: prompt token hash mismatch")
            text = row["reply"]
            require(isinstance(text, str) and text.strip() and len(text) <= 8192
                    and not re.search(r"</?(?:think|analysis|tool_call)>", text, re.I),
                    f"{label}: expected a public text reply")
            check_usage(row, tokens, label)
            calculated = task.score(text)
            require(exact(row["score"], calculated), f"{label}: stored checks disagree with public reply")
            pair[depth] = calculated["reward"]
            totals[depth] += pair[depth]
        wins += pair[4] > pair[1]
        losses += pair[4] < pair[1]
    return {"pairs": len(TASKS), "base_passes": totals[1], "adapter_passes": totals[4],
            "adapter_wins": wins, "adapter_losses": losses, "ties": len(TASKS) - wins - losses}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("record", type=Path, nargs="?", default=DEFAULT_PATH)
    parser.add_argument("--sidecar", type=Path, help="Also verify the released adapter files on disk")
    args = parser.parse_args()
    try:
        if args.sidecar:
            check_sidecar(args.sidecar)
        summary = verify(read_record(args.record))
    except (OSError, ValueError, RecursionError, OverflowError) as error:
        parser.error(str(error))
    print(json.dumps({**summary, "sidecar_files_verified": bool(args.sidecar)}))


if __name__ == "__main__":
    main()
