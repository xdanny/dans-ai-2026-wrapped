"""Recount first-attempt paired trials and inspect v4.2b rewards.

Adapted from xdanny/qwen4-looped-pi, eval_runner.py and training_rlvr.py.
See licenses/LOOP-MIT.txt. Standard library only.
"""

from __future__ import annotations

import math
import random
import statistics
from collections import Counter, defaultdict


def binary(run):
    reward = run["reward"]
    if run["classification"] == "transport_error" or reward is None:
        return None
    if type(reward) not in (int, float) or reward not in (0, 1):
        raise ValueError("Expected a binary verifier reward.")
    return int(reward)


def disposition(task):
    a, b = binary(task["stock"]), binary(task["loop"])
    if a is None or b is None:
        return "missing"
    return ("neither", "loop", "stock", "both")[2 * a + b]


def _interval(clusters):
    # Same task-weighted estimator and sorted family keys as the public runner.
    rng = random.Random(13579)
    population = [(sum(clusters[key]), len(clusters[key])) for key in sorted(clusters)]
    draws = []
    for _ in range(10_000):
        sample = rng.choices(population, k=len(population))
        draws.append(100 * sum(delta for delta, _ in sample) / sum(n for _, n in sample))
    draws.sort()

    def quantile(p):
        at = p * (len(draws) - 1)
        lo = math.floor(at)
        return draws[lo] + (at - lo) * (draws[math.ceil(at)] - draws[lo])

    return [quantile(0.025), quantile(0.975)]


def summarize(tasks):
    """Exclude an incomplete pair from both arms. Bound the full-roster delta."""
    if not tasks or len({t["id"] for t in tasks}) != len(tasks):
        raise ValueError("Task IDs must be unique and the roster nonempty.")
    counts = Counter()
    groups = defaultdict(list)
    lower = upper = 0
    for task in tasks:
        a, b = binary(task["stock"]), binary(task["loop"])
        counts[disposition(task)] += 1
        lower += (b or 0) - (1 if a is None else a)
        upper += (1 if b is None else b) - (a or 0)
        if a is not None and b is not None:
            groups[task["family"]].append(b - a)
    n = len(tasks)
    valid = n - counts["missing"]
    flips = counts["loop"] + counts["stock"]
    tail = sum(math.comb(flips, k) for k in range(min(counts["stock"], counts["loop"]) + 1))
    return {
        "n": n,
        "valid": valid,
        "excluded": counts["missing"],
        "both": counts["both"],
        "neither": counts["neither"],
        "stockOnly": counts["stock"],
        "loopOnly": counts["loop"],
        "stock": counts["stock"] + counts["both"],
        "loop": counts["loop"] + counts["both"],
        "difference_pp": 100 * (counts["loop"] - counts["stock"]) / valid if valid else None,
        "attainable_pp": [100 * lower / n, 100 * upper / n],
        "families": len(groups),
        "ci95_pp": _interval(groups) if valid else None,
        "mcnemar_p": min(1.0, 2 * tail / (1 << flips)) if valid else None,
    }


def reward(
    *,
    solved,
    edited,
    patch,
    verified,
    text_ratio,
    duplicate,
    prefix_duplicate,
    operations,
    budget=56,
):
    """From behavior metrics, compute shaping for a hypothetical training episode."""
    if any(type(x) is not bool for x in (solved, edited, patch, verified)):
        raise ValueError("Flags must be booleans.")
    if not all(0 <= n <= 1 for n in (text_ratio, duplicate, prefix_duplicate)):
        raise ValueError("Ratios must be in [0, 1].")
    if type(budget) is not int or type(operations) is not int or budget < 1 or operations < 0:
        raise ValueError("Invalid operation counts.")
    adjustment = (
        (0.02 if patch and edited else 0)
        + (0.03 if edited and verified else 0)
        + (0.05 * max(0, 1 - operations / budget) if solved else 0)
        - (0.06 if text_ratio < 0.20 and not edited else 0)
        - 0.08 * min(1.0, 3 * max(duplicate, prefix_duplicate))
    )
    return int(solved) + max(-0.14, min(0.10, adjustment))


def advantages(episodes):
    """Before any group sampling weights. Population standard deviation as upstream."""
    scores = [reward(**e) for e in episodes]
    if not scores:
        raise ValueError("An episode group cannot be empty.")
    solves = sum(e["solved"] for e in episodes)
    centered = [s - statistics.mean(scores) for s in scores]
    if solves == len(episodes):
        return [max(-0.25, min(0.25, x / 0.50)) for x in centered]
    divisor = max(0.25 if solves else 0.08, statistics.pstdev(scores))
    ratios = [x / divisor for x in centered]
    return ratios if solves else [max(-1, min(1, x)) for x in ratios]
