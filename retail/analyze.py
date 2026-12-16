"""Recompute the complete paired comparison, retaining timeouts and all failures."""

from __future__ import annotations

from datetime import datetime
import itertools
import math
import random
import statistics
import json
from pathlib import Path

from retail.plan import ARMS, SEED, checked, read


def paired(pairs):
    n = len(pairs)
    gains = sum(x and not y for x, y in pairs)
    losses = sum(y and not x for x, y in pairs)
    both = sum(x and y for x, y in pairs)
    return {
        "n": n,
        "wins": gains,
        "losses": losses,
        "both": both,
        "neither": n - gains - losses - both,
        "deltaPp": 100 * (gains - losses) / n,
    }


def uncertainty(changes):
    if len(changes) != 12 or any(not -4 <= v <= 4 for v in changes):
        raise ValueError("Expected 12 months and 4 pairs per month")
    rng = random.Random(SEED)
    distribution = sorted(
        sum(changes[rng.randrange(12)] for _ in range(12)) * 100 / 48
        for _ in range(20000)
    )

    def percentile(q):
        j = q * (len(distribution) - 1)
        k = int(j)
        return distribution[k] + (j - k) * (distribution[k + 1] - distribution[k])

    flips = sum(
        abs(sum(x * y for x, y in zip(changes, signs))) >= abs(sum(changes))
        for signs in itertools.product((-1, 1), repeat=12)
    )
    return {
        "ci95Pp": [percentile(0.025), percentile(0.975)],
        "extreme": flips,
        "assignments": 4096,
        "signFlipP": flips / 4096,
    }


def expected_pass(v):
    if v.get("error") == "link":
        return False
    return (
        all(v[k]["pass"] is True for k in ("submitted", "exports", "clean"))
        and v["intact"] is True
    )


def analyze(rows):
    design, sig = checked()
    if len(rows) != 192:
        raise ValueError("Incomplete comparison")
    indexed = {}
    prev = None
    for s, r in zip(design["slots"], rows, strict=True):
        arm = s["arm"]
        key = (s["panel"], s["rep"], arm)
        if (
            key in indexed
            or s != r["slot"]
            or r["planSha256"] != sig
            or r["promptSha256"] != design["requestHashes"][arm]
            or type(r["exit"]) != int
            or not math.isfinite(r["elapsed"])
            or r["elapsed"] <= 0
        ):
            raise ValueError("Wrong launch, input or order")
        start, end = map(datetime.fromisoformat, [r["start"], r["finish"]])
        if start >= end or (prev and prev > start):
            raise ValueError("Overlapping runs")
        prev = end
        v = r["verdict"]
        if v["pass"] is not expected_pass(v):
            raise ValueError("Inconsistent decision")
        if (v.get("portability") is not None) != v["pass"]:
            raise ValueError("Missing or unexpected portability challenge")
        indexed[key] = r
    panels = sorted({p for p, _, _ in indexed})
    months = sorted({p[:7] for p in panels})

    def scored(p, i, a):
        return indexed[p, i, a]["verdict"]["pass"]

    groups = {}
    for arm in ARMS:
        runs = [r for r in rows if r["slot"]["arm"] == arm]
        grades = [r["verdict"] for r in runs]
        groups[arm] = {
            "n": len(runs),
            "passed": sum(v["pass"] for v in grades),
            "byRep": [sum(scored(p, i, arm) for p in panels) for i in [1, 2]],
            "flips": sum(scored(p, 1, arm) != scored(p, 2, arm) for p in panels),
            "portable": sum(v["pass"] and v["portability"]["pass"] for v in grades),
            "timeouts": sum(r["exit"] == 124 for r in runs),
            "normalPasses": sum(r["exit"] == 0 and r["verdict"]["pass"] for r in runs),
            "medianSeconds": statistics.median(r["elapsed"] for r in runs),
            "commands": sum(r["commands"] for r in runs),
        }
    comparisons = {}
    for other in ("base", "general", "sol"):
        pairs = {
            (p, i): (scored(p, i, "guide"), scored(p, i, other))
            for p in panels
            for i in [1, 2]
        }
        monthly = [
            {
                "month": month,
                **paired([v for (p, _), v in pairs.items() if p.startswith(month)]),
            }
            for month in months
        ]
        comparisons[other] = {
            **paired(list(pairs.values())),
            "months": monthly,
            "uncertainty": uncertainty([m["wins"] - m["losses"] for m in monthly]),
        }
    return {"planSha256": sig, "groups": groups, "guideVersus": comparisons}


def from_directory(path):
    design, _ = checked()
    return [read(path / "runs" / s["id"] / "run.json") for s in design["slots"]]


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    print(json.dumps(analyze(from_directory(args.root)), indent=2))
