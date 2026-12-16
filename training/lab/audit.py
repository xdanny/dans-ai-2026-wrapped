"""Offline invariants for the compact public evidence and the curated SQL cases."""

from __future__ import annotations

import json

from . import ROOT, read
from .checkpoints import file_sha256
from .outcomes import disposition, summarize
from .sql import extract, grade, original_database, query


def check(ok, name):
    if not ok:
        raise ValueError(f"Evidence check failed for {name}.")


def replay(case_id, *, archive=None):
    """Return fresh SQLite results for recorded SQL, never a new model generation."""
    case = read("cases")[case_id]
    db = case["database"]
    image = original_database(db, archive)
    source = {"case": case_id, "source": case["kind"], "execution": "SQLite now", "turns": []}
    source["tables"] = (
        "original CoSQL"
        if image is not None
        else ("synthetic" if case_id == "repair" else "projected CoSQL")
    )
    if case_id == "repair":
        seed = query(db, case["seed"])
        check(seed == case["seedResult"] and seed["rows"] == [], "empty seed")
        source["seed"] = {"query": case["seed"], "result": seed}
    for turn in case["turns"]:
        expected = query(db, turn["reference"], image=image)
        check(expected == turn["expected"], "reference rows")
        item = {"question": turn["question"], "reference": turn["reference"], "expected": expected}
        if "target" in turn:
            check(extract(turn["target"], brief=True) == turn["reference"], "brief target")
            item["target"] = turn["target"]
        predictions = case.get("variants", [turn] if "generated" in turn else [])
        item["predictions"] = []
        for pred in predictions:
            outcome = grade(
                db, pred["generated"], turn["reference"], ordered=turn["ordered"], image=image
            )
            check(outcome == pred["result"], "recorded result")
            item["predictions"].append(
                {
                    "label": pred.get("label", "Base 9B"),
                    "generated": pred["generated"],
                    "result": outcome,
                }
            )
        source["turns"].append(item)
    return source


def verify_sources():
    folder = ROOT / "reproduction"
    pins = json.loads((folder / "sources.json").read_text(encoding="utf-8"))
    seen = set()
    for edition in pins.values():
        for item in edition["files"].values():
            path = folder / item["file"]
            check(file_sha256(path) == item["sha256"], "historical source " + path.name)
            seen.add(item["file"])
    inputs = json.loads((folder / "inputs.json").read_text(encoding="utf-8"))
    audit = json.loads((folder / "verified.json").read_text(encoding="utf-8"))
    for name in pins:
        for key in inputs[name]:
            check(audit[name][key]["jsonl"] == inputs[name][key], "reconstruction digest")
    check(
        sorted(r["original_manifest"] for r in audit["direct"].values())
        == sorted(read("sft")["direct_inputs"].values()),
        "original direct manifests",
    )
    return len(seen)


def verify(*, archive=None):
    cases = [replay(key) for key in read("cases")]
    checks_original = 0
    if archive is not None:
        for case_id in ("swimming", "pets"):
            original = replay(case_id, archive=archive)
            check(original["turns"] == replay(case_id)["turns"], "complete CoSQL result parity")
            checks_original += sum(1 + len(t["predictions"]) for t in original["turns"])
    checks = sum(1 + len(t["predictions"]) for c in cases for t in c["turns"]) + 1
    counts = {}
    loop = read("loop")
    decode = loop["reported_decode"]
    check(
        decode["tokens_per_second"] == {"1": 120.9, "3": 63.2, "4": 59.6, "5": 50.6},
        "reported speeds",
    )
    devices = decode["device"]
    check(devices["1"] == devices["4"] == devices["5"] != devices["3"], "reported decode hardware")
    for key, panel in loop["panels"].items():
        totals = summarize(panel["tasks"])
        check(totals == panel["summary"], key + " paired results")
        counts[key] = {k: totals[k] for k in ("valid", "excluded", "stock", "loop")}
    deep = loop["panels"]["deep"]["tasks"]
    check(sum(t["earlier_panel"] for t in deep) == 24, "prior panel overlap")
    check(
        sum(t["earlier_panel"] and disposition(t) != "missing" for t in deep) == 23,
        "prior complete panel overlap",
    )
    updates = loop["updates"]
    expected = {
        "optimizer_steps": 16,
        "attempts": 116,
        "solves": 77,
        "completed_groups": 41,
        "groups": 29,
    }
    for key, value in expected.items():
        check(sum(u[key] for u in updates) == value, key)
    sft = read("sft")["panels"]
    for panel in sft.values():
        for row in panel["rows"]:
            check(0 <= row["strict"] <= row["value"] <= panel["turns"], "SQL counts")
    for key, counts_expected in {
        "reference": [148, 237, 392],
        "generated": [33, 61],
        "proxy": [73, 116],
        "recovery": [24, 23, 24, 29],
        "context": [23, 24, 33, 28],
    }.items():
        check([r["value"] for r in sft[key]["rows"]] == counts_expected, key)
    return {
        "sqlite_comparisons_and_seeds": checks,
        "additional_full_database_checks": checks_original,
        "paired_trials": counts,
        "training_updates": len(updates),
        "original_source_files": verify_sources(),
    }
