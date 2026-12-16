"""Rebuild or check the browser chapter from the verified training archive. No network."""

import argparse
import base64
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re
import sqlite3

DEST = Path(__file__).resolve().parents[1]
ARCHIVE = DEST.parents[1] / "training"
DATA = ARCHIVE / "data"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def sqlite_runtime():
    """Unpack the original, inlined sql.js runtime. No user paths or build flags."""
    original = (ARCHIVE / "index.html").read_text(encoding="utf-8")
    bundle = re.search(r'<script type="application/octet-stream" id="engine">([^<]+)</script>', original)
    code = gzip.decompress(base64.b64decode(bundle[1], validate=True))
    manifest = read(ARCHIVE / "web/assets.json")["sql.js"]
    assert hashlib.sha256(code).hexdigest() == manifest["files"]["engine"]["sha256"]
    assert manifest["version"] == "1.17.0"
    return code


def sql_scores():
    sft = read(DATA / "sft.json")
    references = read(DATA / "references.json")["panels"]["reference"]
    assert (references["turns"], references["executed"], len(references["failures"])) == (680, 678, 2)
    inputs = read(ARCHIVE / "reproduction/verified.json")
    direct = inputs["direct"]["cosql_train_v1"]
    fixed = inputs["fixed"]["cosql_train_v1"]
    assert direct["dialogs"] == fixed["dialogs"] == 2159
    assert (direct["schema_dialogs"], fixed["schema_dialogs"]) == (0, 2159)
    assert direct["original_manifest"] == sft["direct_inputs"]["train"]
    assert fixed["jsonl"] == sft["brief_preflight"]["input_sha256"]
    assert inputs["unchanged_targets"] == sft["brief_preflight"]["row_count"] == 7343
    assert sft["brief_preflight"]["database_count"] == 140
    results = {}
    for key in ["reference", "generated"]:
        panel = sft["panels"][key]
        results[key] = [
            {"turns": r["value"], "dialogs": r["whole"]} for r in panel["rows"]
        ]
        assert [r["name"] for r in panel["rows"]] == ["Base 9B", "Direct SQL", "Brief → SQL"][:len(panel["rows"])]
        assert panel["turns"] == 680 and panel["dialogs"] == 193
    assert len(results["reference"]) == 3 and len(results["generated"]) == 2
    assert sft["direct"]["global_step"] == sft["brief"]["max_steps"] == 1620
    assert sft["direct"]["final_epoch"] == 3
    assert sft["brief"]["row_count"] == 7343 and sft["panels"]["proxy"]["dialogs"] == 100
    repair = sft["panels"]["recovery"]
    assert (repair["turns"], repair["dialogs"]) == (43, 12)
    assert [r["name"] for r in repair["rows"][:3]] == ["Base 9B", "Direct · 5 steps", "Repair · 5 steps"]
    results["repair"] = {"turns": repair["turns"], "scores": [r["value"] for r in repair["rows"][:3]]}
    context = sft["panels"]["context"]
    assert context["turns"] == 43 and [r["value"] for r in context["rows"]] == [23,24,33,28]
    example = read(DATA / "cases.json")["repair"]
    assert "'France'" in example["seed"] and example["seedResult"]["rows"] == []
    assert "'FR'" in example["turns"][0]["reference"]
    generated = {r["key"]: r["generated"] for r in example["variants"]}
    assert generated["recovery"] == generated["direct"] and "'France'" in generated["recovery"]
    with sqlite3.connect(":memory:") as db:
        db.executescript((DATA / "revenue.sql").read_text(encoding="utf-8"))
        assert db.execute(example["seed"]).fetchall() == []
        assert db.execute(example["turns"][0]["reference"]).fetchall() == [("Alice", 100.0)]
        try:
            db.execute(generated["recovery"])
        except sqlite3.OperationalError as error:
            assert "no such column: customers.customer_id" in str(error)
        else:
            raise AssertionError("Expected the recorded recovery query to fail")
    return dict(results, turns=680, dialogs=193)


def swimmer_case():
    original = read(DATA / "cases.json")["swimming"]
    assert original["id"] == "cosql_train:0082:swimming"
    seed = (DATA / "swimming.sql").read_text(encoding="utf-8")
    db = sqlite3.connect(":memory:")
    db.executescript(seed)
    db.execute("PRAGMA query_only=ON")
    for turn in original["turns"]:
        assert [list(r) for r in db.execute(turn["reference"])] == turn["expected"]["rows"]
    matched = "SELECT name FROM swimmer WHERE id NOT IN (SELECT swimmer_id FROM record)"
    queries = {
        "without": matched,
        "with": matched.replace("NOT IN", "IN"),
        "all": "SELECT name FROM swimmer",
    }
    assert db.execute(matched).fetchall() == db.execute(original["turns"][2]["reference"]).fetchall()
    assert [len(db.execute(sql).fetchall()) for sql in queries.values()] == [2, 6, 8]
    db.close()
    return {"seed": seed, "queries": queries}


# Four public examples from logs/colab/rlvr_v42_rlvr_0001.log, lines 3–6.
# The first-round case table in Dan's essay supplies the binary verifier labels.
# Preserve this small extract so --check works with no model or external checkout.
FIRST_GROUP = [(8571, 0, -1.09), (4567, 0, -0.91), (7757, 1, 0.91), (4648, 1, 1.08)]


def verify_group(log, table):
    if log:
        raw = log.read_bytes()
        assert hashlib.sha256(raw).hexdigest() == "500b9e1d38a2079717b32adc80e01447915e9e6f43c5f1dbe68fcb877d27b514"
        lines = raw.decode().splitlines()
        for i, (tokens, _, score) in enumerate(FIRST_GROUP):
            assert f"mb0g0e{i}c0-adv{score:+.2f}" in lines[i+2]
            assert int(re.search(r"tok= *(\d+)", lines[i+2])[1]) == tokens
        meta = json.loads(lines[-1])
        assert (meta["objective"], meta["attempts"], meta["solves"]) == ("gspo", 16, 10)
    if table:
        with table.open() as file:
            rows = [r for r in csv.DictReader(file) if r["group"] == "1"]
        assert [(int(r["tokens"]), int(r["reward"])) for r in rows] == [(t, r) for t, r, _ in FIRST_GROUP]


def verify_repair_inputs(sql_source):
    """Compare the two public, one-row training files from the original SQL checkout."""
    manifest = read(DATA / "sources.json")["sql"]["files"]
    inputs = []
    for arm in ("behavior_recovery_direct_sql", "behavior_recovery"):
        filename = f"docs/data_artifacts/{arm}_training_rows.jsonl"
        data = (sql_source / filename).read_bytes()
        assert hashlib.sha256(data).hexdigest() == manifest[filename]
        inputs.append(json.loads(data)["messages"])
    direct, repair = inputs
    assert direct[0] != repair[0] and direct[2] == repair[2]
    contexts = [item[1]["content"].rsplit("\n", 1) for item in inputs]
    assert contexts[0][0] == contexts[1][0]
    assert "Observed previous rows: []" in contexts[0][0] and "'France'" in contexts[0][0]
    assert [row[1] for row in contexts] == ["Return only SQL.", "Return only the repaired SQL."]


def code_scores():
    records = read(DATA / "loop.json")
    assert len(records["freeze"]["ext24_ablation_scoreboard"]) == 7
    assert records["freeze"]["winning_arm"] == "LP_u01_t4"
    assert records["freeze"]["inference_overrides"]["num_passes"] == 4
    spec, pi = (records["warmup"][name] for name in ("spec", "1b"))
    assert (spec["steps"], spec["ce_windows"], pi["pi_steps"], pi["ce_windows"]) == (15, 94, 20, 39)
    assert spec["carry_gain_t3"] > 0 > pi["carry_gain_t3"] and not spec["gate_passed"] and not pi["gate_passed"]
    assert (spec["scored_tokens"], pi["scored_tokens"]) == (3560, 2701)
    assert (records["pool_count"], records["protocol"]["train_family_count"]) == (992, 870)
    assert (records["budget"]["max_turns"], records["budget"]["max_episode_tokens"]) == (64, 24576)
    assert len(records["updates"]) == 8 and all(row["optimizer_steps"] == 2 for row in records["updates"])
    assert sum(row["groups"] for row in records["updates"]) == 29
    assert records["updates"][0]["attempts"] == 16 and records["updates"][0]["groups"] == 4
    board = records["freeze"]["ext24_ablation_scoreboard"]
    settings = ["B0_stock_t1", "P0_u01_t1", "L_s1a_t4", "LP_u01_d1_t4", "LP_u01_t3", "LP_u01_t4", "LP_u01_t5"]
    assert set(board) == set(settings) and all(v["n"] == 24 for v in board.values())
    assert max(board, key=lambda k:board[k]["solves"]) == records["freeze"]["winning_arm"]
    speed = records["reported_decode"]
    assert speed["device"]["1"] == speed["device"]["4"] == "RTX PRO 6000 Blackwell 96 GB"
    results = {}
    deep = []
    for key, panel in records["panels"].items():
        pairs = []
        assert len({r["id"] for r in panel["tasks"]}) == len(panel["tasks"])
        for task in panel["tasks"]:
            trials = [task["stock"], task["loop"]]
            if any(r["classification"] == "transport_error" or r["reward"] is None for r in trials):
                continue
            assert all(r["reward"] in (0, 1) for r in trials)
            pairs.append(tuple(r["reward"] for r in trials))
            if key == "deep":
                flat = [
                    {k: r[k] for k in ("reward", "classification", "turns", "primitive_ops", "output_tokens")}
                    for r in trials
                ]
                deep.append({
                    "id": task["id"],
                    "repo": task["repo"],
                    "stock": flat[0],
                    "loop": flat[1],
                    "reused": task["earlier_panel"],
                })
        counts = {
            "valid": len(pairs),
            "stock": sum(a for a, _ in pairs),
            "loop": sum(b for _, b in pairs),
            "stockOnly": pairs.count((1, 0)),
            "loopOnly": pairs.count((0, 1)),
            "both": pairs.count((1, 1)),
            "neither": pairs.count((0, 0)),
        }
        assert all(panel["summary"][k] == v for k, v in counts.items())
        results[key] = counts
    assert len(deep) == 107 and len(records["panels"]["deep"]["tasks"]) == 113
    assert sum(row["reused"] for row in deep) == 23
    assert all(not row["reused"] for row in deep if row["stock"]["reward"] or row["loop"]["reward"])
    wins = [row[side] for row in deep for side in ("stock", "loop") if row[side]["reward"]]
    assert len(wins) == 6 and all(trial["classification"] in ("turn_cap", "token_cap") for trial in wins)
    return {
        "scores": results,
        "tasks": deep,
        "firstGroup": [dict(tokens=t, reward=r, advantage=a) for t, r, a in FIRST_GROUP],
        "settings": {key: board[key]["solves"] for key in settings},
        "speed": {n: speed["tokens_per_second"][n] for n in ("1", "4")},
    }


def credits():
    text = [
        "Dan’s AI 2026 wrapped · Training",
        "",
        "This page adapts a swimming dialogue and a reduced example database from CoSQL.",
        "CoSQL, Tao Yu et al., 2019. https://yale-lily.github.io/cosql",
        "Changes include shortened questions, reduced tables, a record chart,",
        "and two extra query variants. The adapted material remains under CC BY-SA 4.0.",
        "https://creativecommons.org/licenses/by-sa/4.0/",
        "",
        "The selection and first held-out comparisons aggregate scores on SWE-rebench V2.1",
        "by ibragim-bad and contributors. https://huggingface.co/datasets/ibragim-bad/SWE-rebench-V2.1",
        "https://creativecommons.org/licenses/by/4.0/",
        "",
        "The DeepSWE comparison uses project names, issue IDs and Dan’s test results.",
        "No patches, benchmark tasks or third-party project code are included.",
        "https://github.com/datacurve-ai/deep-swe/tree/0b9fabbb63b9104d678fe965e1632f2dd9eaa2ea",
        "",
        "Dan's SQL and coding projects supplied the reported results.",
        "https://github.com/xdanny/multiturn-sql-finetuning/tree/c66e9708b7cdce6f5804b76ab37a008487d95621",
        "https://github.com/xdanny/qwen4-looped-pi/tree/320add0988d36d42b5d6d4289031f602258acd20",
        "The loop builds on Jason Titus’s work. https://github.com/jasontitus/loopedqwen",
        "The browser replay uses sql.js 1.17.0 and SQLite (public domain).",
        "https://github.com/sql-js/sql.js/tree/848ebd0a420191143abb45feba5cae2f8043d96a",
    ]
    for name in ("SQL-MIT", "LOOP-MIT", "Jason-Titus-MIT", "sql.js-MIT"):
        text += ["", name, "", (ARCHIVE / "licenses" / f"{name}.txt").read_text(encoding="utf-8").strip()]
    return "\n".join(line.rstrip() for line in "\n".join(text).splitlines()) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify without writing any files")
    parser.add_argument("--round-log", type=Path, help="Optional original rlvr_v42_rlvr_0001.log")
    parser.add_argument("--round-table", type=Path, help="Optional first-round.csv from the coding essay")
    parser.add_argument("--sql-source", type=Path, help="Optional original multiturn-sql-finetuning checkout at c66e9708")
    args = parser.parse_args()
    verify_group(args.round_log, args.round_table)
    if args.sql_source:
        verify_repair_inputs(args.sql_source)
    facts = {"sql": sql_scores(), "swimming": swimmer_case(), "coding": code_scores()}
    outputs = {
        "sqlite.js": sqlite_runtime(),
        "results.json": (json.dumps(facts, ensure_ascii=False, indent=2) + "\n").encode(),
        "credits.txt": credits().encode(),
    }
    for name, contents in outputs.items():
        dest = DEST / name
        if args.check:
            if contents != dest.read_bytes():
                raise SystemExit(f"Regenerate {name} via site/training/_checks/derive.py")
        else:
            dest.write_bytes(contents)
    print("Verified both SQL histories and repair, four RLVR attempts, seven selection scores, 107 pairs, licenses and SQLite.")


if __name__ == "__main__":
    main()
