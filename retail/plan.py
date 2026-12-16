"""Lock the prompts, grader, order and all input hashes before launching the agents."""

from __future__ import annotations

from collections import Counter
import hashlib
from itertools import permutations
import json
from pathlib import Path
import random

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
PLAN = HERE / "plan.json"
ARMS = ("base", "guide", "general", "sol")
SEED = 20261216
BUDGET = 300
QWEN = "Qwen4-35B-A3B-UD-Q6_K_XL"
SOL = "gpt-6.2-sol"
LIB = "pipeline/src/codex_taxi_distillation_demo/"
EXTERNAL = [
    "pipeline/uv.lock",
    "native/lock.json",
    "native/runtime.py",
    LIB + "workspace.py",
    LIB + "splash_client.py",
    LIB + "codex_runner.py",
    "pipeline/study/teaching/traces/index.json",
]
BOUND = [
    "brief",
    "skill",
    "solution",
    "data",
    "oracle.py",
    "experiment.py",
    "distill.py",
    "inputs.py",
    "plan.py",
    "grade.py",
    "preflight.py",
    "preflight.json",
    "probe.py",
    "analyze.py",
    "protocol.md",
]


def sha(value):
    return hashlib.sha256(value).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def prompt(arm):
    if arm not in ARMS:
        raise ValueError(arm)
    request = (HERE / "brief/request.txt").read_text()
    if arm in ("guide", "general"):
        extra = "procedure.md" if arm == "guide" else "general.md"
        request += (
            "\nHere is an extra guide for this project.\n\n"
            + (HERE / "skill" / extra).read_text()
        )
    return request


def schedule():
    rng = random.Random(SEED)
    panels = sorted(read(HERE / "data/manifest.json")["panels"])
    orders = list(permutations(ARMS))
    rng.shuffle(orders)
    assignment = dict(zip(panels, orders, strict=True))
    slots = []
    for rep in [1, 2]:
        subsets = panels.copy()
        rng.shuffle(subsets)
        for group in subsets:
            order = assignment[group]
            for arm in order if rep == 1 else order[::-1]:
                slots.append(
                    {
                        "id": f"{rep}-{group}-{arm}",
                        "panel": group,
                        "rep": rep,
                        "arm": arm,
                        "position": len(slots) % 4 + 1,
                        "sequence": len(slots) + 1,
                    }
                )
    if len(set(s["id"] for s in slots)) != 192 or set(
        Counter((s["rep"], s["arm"], s["position"]) for s in slots).values()
    ) != {6}:
        raise ValueError("Unbalanced design")
    return slots


def registration():
    files = [PROJECT / f for f in EXTERNAL]
    for name in BOUND:
        root = HERE / name
        if root.is_dir():
            files.extend(
                f for f in root.rglob("*") if f.is_file() and not f.name.startswith(".")
            )
        else:
            files.append(root)
    return {
        "schema": 1,
        "seed": SEED,
        "budgetSeconds": BUDGET,
        "models": {"base": QWEN, "guide": QWEN, "general": QWEN, "sol": SOL},
        "inputHashes": {
            str(p.relative_to(PROJECT)): sha(p.read_bytes()) for p in sorted(files)
        },
        "requestHashes": {a: sha(prompt(a).encode()) for a in ARMS},
        "slots": schedule(),
    }


def checked():
    doc = read(PLAN)
    current = registration()
    if current != doc:
        changes = {
            name
            for name in set(current["inputHashes"]) | set(doc["inputHashes"])
            if current["inputHashes"].get(name) != doc["inputHashes"].get(name)
        }
        raise ValueError(f"Different design or source files {sorted(changes)}")
    return doc, sha(PLAN.read_bytes())


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--freeze", action="store_true")
    args = parser.parse_args()
    if args.freeze:
        with PLAN.open("x") as f:
            f.write(json.dumps(registration(), indent=2, sort_keys=True) + "\n")
    doc, sig = checked()
    print(len(doc["slots"]), "slots, frozen SHA-256", sig)
