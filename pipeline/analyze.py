"""Reproduce the registered Taxi comparisons from public run receipts, offline.

Run python3 pipeline/analyze.py [--partial] [--in FILE] [--out FILE].
See ANALYSIS.md for denominators, missing usage and uncertainty conventions.
"""

from __future__ import annotations

import argparse
import hashlib
import itertools
import json
import math
import random
import re
import tempfile
from collections import Counter
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path
from typing import Any

Record = dict[str, Any]
Outcomes = dict[tuple[str, int, str], bool]

STUDY = Path(__file__).resolve().parent / "study"
SCHEDULE = STUDY / "schedule.json"
RESULTS = STUDY / "results"
CONDITIONS = ("standard", "general", "trace")
SERVICES = ("green", "yellow")
MONTHS = tuple(f"2025-{m:02}" for m in range(1, 13))
DATASETS = tuple(f"{s}-{m}" for s in SERVICES for m in MONTHS)
BLOCKS = tuple(itertools.product(DATASETS, (1, 2)))
BOOTSTRAPS = 20_000
TOKEN_FIELDS = {
    "input": "input_tokens",
    "cachedInput": "cached_input_tokens",
    "output": "output_tokens",
}


def require(ok: bool, message: str) -> None:
    if not ok:
        raise ValueError(message)


def registered() -> tuple[str, Record]:
    """Use the exact schedule bytes as the trust anchor, without loading the runner."""
    data = SCHEDULE.read_bytes()
    design = json.loads(data)["design"]
    slots = design["slots"]
    ids = {f"{r}-{d}-{c}" for d, r in BLOCKS for c in CONDITIONS}
    require(len(slots) == len(ids) and {s["id"] for s in slots} == ids, "Invalid schedule")
    for number, slot in enumerate(slots, 1):
        require(
            slot["number"] == number
            and slot["id"] == f"{slot['rep']}-{slot['dataset']}-{slot['condition']}"
            and slot["position"] == (number - 1) % 3 + 1,
            f"Invalid registered slot {number}",
        )
    return hashlib.sha256(data).hexdigest(), design


def validate_attempt(a: Record, i: int, slot: Record, design: Record) -> None:
    label = f"{slot['id']} attempt {i}"
    require(isinstance(a, dict), f"{label}: expected an object")
    for key, expected in {
        "attempt": i,
        "budget": design["budgetSeconds"][i - 1],
        "promptSha256": design["prompts"][slot["condition"]][i - 1],
        "events_file": f"attempt-{i}.events.jsonl",
        "verification_file": f"attempt-{i}.verification.json",
        "workspace_snapshot": f"attempt-{i}.workspace",
    }.items():
        require(type(a.get(key)) is type(expected) and a[key] == expected, f"{label}: wrong {key}")
    for key in ("accepted", "independent", "receiptIntact", "timeout"):
        require(type(a.get(key)) is bool, f"{label}: invalid {key}")
    require(type(a.get("exit_code")) is int, f"{label}: invalid exit_code")
    require(a["timeout"] == (a["exit_code"] == 124), f"{label}: inconsistent timeout")
    require(type(a.get("commands")) is int and a["commands"] >= 0, f"{label}: invalid commands")
    elapsed = a.get("elapsed_seconds")
    require(
        isinstance(elapsed, (int, float))
        and not isinstance(elapsed, bool)
        and math.isfinite(elapsed)
        and elapsed >= 0,
        f"{label}: invalid elapsed_seconds",
    )
    findings = a.get("findings")
    require(
        isinstance(findings, list)
        and all(isinstance(f, str) for f in findings)
        and bool(findings) != a["accepted"],
        f"{label}: findings disagree with the original verifier",
    )
    usage = a.get("usage")
    if usage is not None and usage != {}:
        require(
            isinstance(usage, dict)
            and all(type(usage.get(k)) is int and usage[k] >= 0 for k in TOKEN_FIELDS.values()),
            f"{label}: invalid usage",
        )


def validate_run(run: Record, slot: Record, signature: str, design: Record) -> None:
    label = slot["id"]
    require(
        type(run.get("schema_version")) is int and run["schema_version"] == 1,
        f"{label}: invalid schema_version",
    )
    require(run.get("scheduleSha256") == signature, f"{label}: wrong scheduleSha256")
    # A JSON comparison distinguishes booleans from integers in the slot metadata.
    require(
        json.dumps(run.get("slot"), sort_keys=True) == json.dumps(slot, sort_keys=True),
        f"{label}: slot differs from schedule",
    )
    require(
        run.get("model") == design["model"] and run.get("provider") == "splash",
        f"{label}: wrong model or provider",
    )
    expected = ["dbt-data-product", "duckdb-analysis"]
    if slot["condition"] != "standard":
        expected.append("taxi-data-product-delivery")
    require(run.get("selected_skills") == expected, f"{label}: wrong selected_skills")
    sha = run.get("input_receipt_sha256")
    require(
        isinstance(sha, str) and bool(re.fullmatch("[0-9a-f]{64}", sha)),
        f"{label}: invalid input_receipt_sha256",
    )
    try:
        start, end = (
            datetime.fromisoformat(str(run.get(k)).replace("Z", "+00:00"))
            for k in ("started_at", "finished_at")
        )
    except ValueError as exc:
        raise ValueError(f"{label}: invalid timestamps") from exc
    require(bool(start.tzinfo and end.tzinfo) and end >= start, f"{label}: inconsistent timestamps")
    attempts = run.get("attempts")
    if not isinstance(attempts, list) or not 1 <= len(attempts) <= 2:
        raise ValueError(f"{label}: invalid attempts")
    for i, a in enumerate(attempts, 1):
        validate_attempt(a, i, slot, design)
    require((len(attempts) == 1) == attempts[0]["accepted"], f"{label}: missing or extra repair")
    require(run.get("accepted") is attempts[-1]["accepted"], f"{label}: inconsistent final result")


def percent(n: int, d: int) -> float | None:
    return round(100 * n / d, 6) if d else None


def quantile(ordered: Sequence[float], q: float) -> float:
    """Linear interpolation between adjacent observations, including both endpoints."""
    index = (len(ordered) - 1) * q
    low, high = ordered[math.floor(index)], ordered[math.ceil(index)]
    return round(low + (high - low) * (index % 1), 8)


def describe(groups: list[list[Record]]) -> Record:
    """Summarize last outcomes, with the work of every attempt included in each group."""
    last = [g[-1] for g in groups]
    all_attempts = [a for g in groups for a in g]
    seconds = sorted(round(math.fsum(a["elapsed_seconds"] for a in g), 8) for g in groups)
    # parse_usage() emits three zeros when a turn.completed usage event never arrived.
    observed = [
        a["usage"]
        for a in all_attempts
        if a.get("usage") and any(a["usage"][key] for key in TOKEN_FIELDS.values())
    ]
    tokens = {
        name: sum(u[key] for u in observed) if observed else None
        for name, key in TOKEN_FIELDS.items()
    }
    n = len(last)
    accepted = sum(a["accepted"] for a in last)
    normal = [a for a in last if a["exit_code"] == 0]
    timeouts = [a for a in last if a["timeout"]]
    other = [a for a in last if a["exit_code"] not in (0, 124)]
    return {
        "n": n,
        "accepted": accepted,
        "pct": percent(accepted, n),
        "normal": len(normal),
        "normalAccepted": sum(a["accepted"] for a in normal),
        "timeouts": len(timeouts),
        "timeoutAccepted": sum(a["accepted"] for a in timeouts),
        "otherExits": len(other),
        "otherAccepted": sum(a["accepted"] for a in other),
        "hadTimeout": sum(any(a["timeout"] for a in g) for g in groups),
        "independent": sum(a["independent"] for a in last),
        "disagreements": sum(a["independent"] != a["accepted"] for a in last),
        "receiptChanges": sum(not a["receiptIntact"] for a in last),
        "commands": sum(a["commands"] for a in all_attempts),
        "seconds": {
            "min": seconds[0] if n else None,
            "p25": quantile(seconds, 0.25) if n else None,
            "median": quantile(seconds, 0.5) if n else None,
            "p75": quantile(seconds, 0.75) if n else None,
            "max": seconds[-1] if n else None,
            "total": round(math.fsum(seconds), 8),
        },
        "tokens": {
            **tokens,
            "reported": len(observed),
            "missing": len(all_attempts) - len(observed),
        },
    }


def paired(pairs: list[tuple[bool, bool]]) -> Record:
    """The first member of each pair is trace (or repetition two for stability)."""
    counts = Counter(pairs)
    gains, losses = counts[True, False], counts[False, True]
    return {
        "pairs": len(pairs),
        "gains": gains,
        "losses": losses,
        "ties": len(pairs) - gains - losses,
        "bothAccepted": counts[True, True],
        "bothRejected": counts[False, False],
        "deltaPp": percent(gains - losses, len(pairs)),
    }


def uncertainty(nets: list[int], seed: int) -> Record:
    """Each month supplies four matched differences. Keep integer nets through sign tests."""
    rng = random.Random(seed)
    k = len(nets)
    draws = sorted(sum(nets[rng.randrange(k)] for _ in range(k)) for _ in range(BOOTSTRAPS))
    ci = [round(100 * quantile(draws, q) / len(BLOCKS), 6) for q in (0.025, 0.975)]
    observed = abs(sum(nets))
    extreme = sum(
        abs(sum(nets[i] * sign for i, sign in enumerate(signs))) >= observed
        for signs in itertools.product((-1, 1), repeat=k)
    )
    return {
        "seed": seed,
        "bootstrapSamples": BOOTSTRAPS,
        "ci95Pp": ci,
        "signAssignments": 2**k,
        "extremeAssignments": extreme,
        "signFlipP": extreme / 2**k,
    }


def comparison(outcomes: Outcomes, control: str, *, seed: int | None, complete: bool) -> Record:
    pairs = {
        (d, r): (outcomes[d, r, "trace"], outcomes[d, r, control])
        for d, r in BLOCKS
        if (d, r, "trace") in outcomes and (d, r, control) in outcomes
    }

    def subset(service: str = "", rep: int | None = None, month: str = "") -> Record:
        return paired(
            [
                v
                for (d, r), v in pairs.items()
                if d.startswith(service) and d.endswith(month) and (rep is None or r == rep)
            ]
        )

    result: Record = {
        **subset(),
        "byService": {s: subset(s) for s in SERVICES},
        "byRep": {str(r): subset(rep=r) for r in (1, 2)},
        "byServiceRep": {s: {str(r): subset(s, r) for r in (1, 2)} for s in SERVICES},
    }
    if seed is not None:
        months = {m: subset(month=m) for m in MONTHS}
        result["months"] = [
            {"month": m, "pairs": v["pairs"], "deltaPp": v["deltaPp"]} for m, v in months.items()
        ]
        nets = [v["gains"] - v["losses"] for v in months.values()]
        result["uncertainty"] = uncertainty(nets, seed) if complete else None
    return result


def stability(scores: Outcomes, condition: str) -> Record:
    pairs = {
        d: (scores[d, 2, condition], scores[d, 1, condition])
        for d in DATASETS
        if (d, 2, condition) in scores and (d, 1, condition) in scores
    }
    return {
        **paired(list(pairs.values())),
        "changedInputs": [d for d, (second, first) in pairs.items() if first != second],
    }


def analyze(payload: Record, *, partial: bool = False) -> Record:
    """Validate a public runs.json object and return a deterministic JSON-ready summary."""
    signature, design = registered()
    require(
        isinstance(payload, dict) and type(payload.get("schema")) is int and payload["schema"] == 1,
        "Expected schema 1",
    )
    require(payload.get("scheduleSha256") == signature, "Wrong scheduleSha256")
    require(isinstance(payload.get("runs"), list), "Expected a runs array")
    slots = {s["id"]: s for s in design["slots"]}
    submitted = {}
    receipts: dict[tuple[str, str], str] = {}
    for run in payload["runs"]:
        require(isinstance(run, dict), "Each run must be an object")
        key = run.get("run_id")
        require(isinstance(key, str) and key in slots, f"Unknown scheduled slot {key!r}")
        require(key not in submitted, f"Duplicate slot {key}")
        slot = slots[key]
        validate_run(run, slot, signature, design)
        cell = (slot["dataset"], slot["condition"])
        sha = run["input_receipt_sha256"]
        require(receipts.setdefault(cell, sha) == sha, f"{key}: receipt changed across repeats")
        submitted[key] = run
    missing = [k for k in slots if k not in submitted]
    require(
        partial or not missing,
        f"Missing {len(missing)} of {len(slots)} slots. Use --partial to report coverage.",
    )
    runs = [submitted[k] for k in slots if k in submitted]
    blocks = Counter((r["slot"]["dataset"], r["slot"]["rep"]) for r in runs)
    coverage = {
        "planned": len(slots),
        "completed": len(runs),
        "attempts": sum(len(r["attempts"]) for r in runs),
        "timeouts": sum(a["timeout"] for r in runs for a in r["attempts"]),
        "excluded": len(missing),
        "missing": missing,
        "plannedBlocks": len(BLOCKS),
        "completeBlocks": sum(n == 3 for n in blocks.values()),
        "partialBlocks": sum(n < 3 for n in blocks.values()),
        "emptyBlocks": len(BLOCKS) - len(blocks),
    }
    outcomes: dict[str, Outcomes] = {"first": {}, "final": {}}
    for run in runs:
        slot = run["slot"]
        block = (slot["dataset"], slot["rep"], slot["condition"])
        outcomes["first"][block] = run["attempts"][0]["accepted"]
        outcomes["final"][block] = run["attempts"][-1]["accepted"]
    conditions = {}
    for c in CONDITIONS:
        projects = [r["attempts"] for r in runs if r["slot"]["condition"] == c]
        conditions[c] = {
            "first": describe([g[:1] for g in projects]),
            "repair": describe([g[1:] for g in projects if len(g) == 2]),
            "final": describe(projects),
            "stability": {stage: stability(scores, c) for stage, scores in outcomes.items()},
        }
    comparisons = {
        "trace-" + control: {
            stage: comparison(
                scores,
                control,
                seed=design["seed"] if stage == "first" else None,
                complete=not missing,
            )
            for stage, scores in outcomes.items()
        }
        for control in ("standard", "general")
    }
    diagnostics: dict[str, list[Record]] = {
        "auditDisagreements": [],
        "receiptChanges": [],
        "otherExits": [],
    }
    for run in runs:
        for a in run["attempts"]:
            ref = {"id": run["run_id"], "attempt": a["attempt"]}
            if a["independent"] != a["accepted"]:
                diagnostics["auditDisagreements"].append({**ref, "accepted": a["accepted"]})
            if not a["receiptIntact"]:
                diagnostics["receiptChanges"].append(ref)
            if a["exit_code"] not in (0, 124):
                diagnostics["otherExits"].append({**ref, "exitCode": a["exit_code"]})
    return {
        "schema": 1,
        "scheduleSha256": signature,
        "model": design["model"],
        "complete": not missing,
        "coverage": coverage,
        "conditions": conditions,
        "comparisons": comparisons,
        "diagnostics": diagnostics,
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--partial", action="store_true", help="Allow missing completed slots")
    parser.add_argument("--in", dest="source", type=Path, default=RESULTS / "runs.json")
    parser.add_argument("--out", type=Path, default=RESULTS / "summary.json")
    args = parser.parse_args(argv)
    if args.partial and args.out.resolve().is_relative_to(RESULTS.resolve()):
        parser.error("Use --out outside study/results for partial analyses")
    if args.out.resolve() in (args.source.resolve(), SCHEDULE.resolve()):
        parser.error("Choose an output separate from the input and frozen schedule")
    try:
        result = analyze(json.loads(args.source.read_bytes()), partial=args.partial)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile("w", dir=args.out.parent, delete=False) as handle:
            json.dump(result, handle, sort_keys=True, indent=2, allow_nan=False)
            handle.write("\n")
        Path(handle.name).replace(args.out)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    c = result["coverage"]
    print(f"{c['completed']}/{c['planned']} projects, {c['completeBlocks']} complete blocks")


if __name__ == "__main__":
    main()
