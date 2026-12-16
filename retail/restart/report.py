"""Verify the sealed December attempt records and write two task reports."""

import argparse
import statistics
import tempfile
from pathlib import Path

from retail import analyze, export, grade, plan
from retail.incremental import oracle as change_oracle
from retail.restart import grading, inputs, journal, meter, trial

PIN = "fa13b28a85ab676f05a4753bc6c8a38bdadbacce17322278a81e0a790132452a"
ARTIFACTS = {
    "single": ("results.json", "traces.json"),
    "incremental": ("incremental.json", "incremental-traces.json"),
}


def settings(design):
    common = ("models", "effort", "context", "autoCompact", "budgetSeconds")
    return {
        **{k: design[k] for k in common},
        "tokens": design["skillTokens"],
        "bodyTokens": design["bodyTokens"],
        "codex": trial.CLIENT,
        "splash": "1.8.0",
        "planSha256": PIN,
    }


def panel_info(panel, source):
    item = source["panels"][panel]
    dates = {"start": source["first"], "end": source["last"]}
    if panel in inputs.SINGLE:
        return {**dates, **{k: item[k] for k in ("rows", "tables", "queries")}}
    steps = {}
    for step, tables in zip(inputs.STEPS, grading.expected(panel), strict=True):
        steps[step] = {
            "delivered": item["deliveryRows"][step],
            "tables": {name: len(rows) for name, rows in tables.items()},
            "queries": [len(result) for result in change_oracle.answers(tables)],
        }
    return {
        **dates,
        "rows": steps["initial"]["delivered"],
        "sales": item["sourceSales"],
        "steps": steps,
    }


def study(design, task):
    brief = trial.HERE / "brief" / task
    source = plan.read(trial.HERE / "inputs.json")
    return {
        "task": task,
        "plan": PIN,
        "budgetSeconds": trial.LIMIT,
        "order": [s["id"] for s in design["slots"] if s["task"] == task],
        "prompts": design["requestHashes"][task],
        "request": (brief / "request.txt").read_text(),
        "assignment": (brief / "assignment.md").read_text(),
        "schema": plan.read(brief / "tables.json"),
        "questions": (brief / "questions.sql").read_text().strip().split("\n\n"),
        "panels": {k: panel_info(k, source) for k in design["panels"][task]},
    }


def complete_submission(v):
    return v.get("intact") is True and all(
        v.get(key, {}).get("pass") is True for key in ("submitted", "exports")
    )


def group(attempts, task):
    # The caller orders attempts A1, A2, B1, B2 or C1, C2, D1, D2.
    passed = [r for r in attempts if r["pass"]]
    grades = [r["verdict"] for r in attempts]
    repeated = [(attempts[i]["pass"], attempts[i + 1]["pass"]) for i in (0, 2)]
    result = {
        "n": len(attempts),
        "passed": len(passed),
        "byRep": [sum(r["rep"] == n for r in passed) for n in (1, 2)],
        "flips": sum(a != b for a, b in repeated),
        "twice": sum(a and b for a, b in repeated),
        "submitted": sum(map(complete_submission, grades)),
        "timeouts": sum(r["exit"] == 124 for r in attempts),
        "normalPasses": sum(r["exit"] == 0 for r in passed),
        "medianSeconds": statistics.median(r["elapsed"] for r in attempts),
        "commands": sum(r["commands"] for r in attempts),
    }
    if task == "incremental":
        result["stages"] = {
            step: sum(
                v.get("stages", {}).get(step, {}).get("pass") is True for v in grades
            )
            for step in inputs.STEPS
        }
    else:
        result["portable"] = sum(
            (v.get("portability") or {}).get("pass") is True for v in grades
        )
    return result


def scores(task, runs):
    expected = [s for s in trial.schedule() if s["task"] == task]
    if len(runs) != 16 or len(expected) != 16:
        raise ValueError("Incomplete task")
    for slot, r in zip(expected, runs, strict=True):
        if (
            any(r[k] != v for k, v in slot.items())
            or r["planSha256"] != PIN
            or type(r["pass"]) is not bool
        ):
            raise ValueError("Misassigned or missing attempt")
    index = {(r["panel"], r["rep"], r["arm"]): r for r in runs}
    matched = {
        arm: [index[p, rep, arm] for p in trial.TASKS[task] for rep in (1, 2)]
        for arm in trial.ARMS
    }
    return {
        "planSha256": PIN,
        "groups": {arm: group(rows, task) for arm, rows in matched.items()},
        "augmentedVersus": {
            arm: analyze.paired(
                [
                    (l["pass"], r["pass"])
                    for l, r in zip(matched["augmented"], rows, strict=True)
                ]
            )
            for arm, rows in matched.items()
            if arm != "augmented"
        },
    }


def load_grade(folder, receipt, recheck):
    path = folder / "run.json"
    if plan.read(folder / "grades.json") != {"run.json": grade.digest(path)}:
        raise ValueError("Archived grade changed")
    run = plan.read(path)
    verdict = run.pop("verdict")
    slot = receipt["slot"]
    if run != receipt or trial.accepted(slot["task"], verdict) is not verdict["pass"]:
        raise ValueError("Grade differs from the submission")
    if (
        slot["task"] == "single"
        and (verdict.get("portability") is not None) != verdict["pass"]
    ):
        raise ValueError("Unexpected portability check")
    if recheck:
        with tempfile.TemporaryDirectory() as tmp:
            replay = grading.assess(
                folder / "project",
                slot["panel"],
                plan.read(folder / "receipt.json"),
                Path(tmp),
            )
        if replay != verdict:
            raise ValueError("Independent rebuild differs for " + folder.name)
        print("Verified", slot["sequence"], "of 32", flush=True)
    return verdict


def attempt(folder, record, design, usage, recheck):
    slot = record["slot"]
    arm = slot["arm"]
    verdict = load_grade(folder, record, recheck)
    raw = (folder / "events.jsonl").read_bytes()
    if plan.sha(raw) != record["eventsSha256"]:
        raise ValueError("Changed event stream")
    actions, _ = export.project(raw, record["exit"] == 124)
    if len(actions) != record["commands"]:
        raise ValueError("Missing or repeated command")
    activation = None
    if arm in trial.SKILLS:
        observed = plan.read(folder / "activation.json")
        activation = {
            "name": "dbt-duckdb",
            "loaded": True,
            "tokens": design["skillTokens"][arm],
            "sha256": observed["skills"]["dbt-duckdb"],
            "httpStatus": observed["httpStatus"],
        }
        if activation["sha256"] != design["skillSha256"][arm]:
            raise ValueError("Runtime skill mismatch")
    captured = (
        "elapsed",
        "exit",
        "commands",
        "projectSha256",
        "eventsSha256",
        "planSha256",
        "promptSha256",
        "activationSha256",
        "receiptSha256",
    )
    row = {
        **slot,
        **{key: record[key] for key in captured},
        "pass": verdict["pass"],
        "verdict": export.report(verdict),
        "effort": design["effort"][arm],
        "activation": activation,
        **usage,
    }
    return row, actions


def prepare(root, destination, logs, recheck=False):
    design, signature = trial.checked()
    if signature != PIN or design["primary"] != ["augmented", "base"]:
        raise ValueError("Unrecognized study")
    records = trial.complete(root)
    if any(r["scopeFlags"]["hidden"] for _, r in records):
        raise ValueError("Inspect possible access to hidden files")
    setup = plan.read(root / "setup.json")
    if setup != settings(design):
        raise ValueError("Unexpected model, client, context, skill size or budget")
    usage = meter.checked(root, logs)
    batches = {task: [] for task in trial.TASKS}
    for folder, record in records:
        batches[record["slot"]["task"]].append(
            attempt(folder, record, design, usage[folder.name], recheck)
        )
    # Grade and validate the full cohort before emitting either task.
    attempts = journal.entries(root)
    retired = [entry["attempt"] for entry in attempts if entry["event"] == "empty"]
    reports = {}
    for task, batch in batches.items():
        runs = [row for row, _ in batch]
        info = study(design, task)
        info["interruptions"] = [rid for rid in retired if rid in info["order"]]
        reports[task] = {
            "setup": setup,
            "study": info,
            "runs": runs,
            "scores": scores(task, runs),
        }
    for task, (filename, tracefile) in ARTIFACTS.items():
        traces = {row["id"]: actions for row, actions in batches[task]}
        export.write(destination, tracefile, traces)
        reports[task]["study"]["tracesSha256"] = grade.digest(destination / tracefile)
        export.write(destination, filename, reports[task])
    (destination / "plan.json").write_bytes(trial.REGISTRATION.read_bytes())


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root", type=Path)
    cli.add_argument("destination", type=Path)
    cli.add_argument("--log", action="append", required=True, type=Path)
    cli.add_argument(
        "--recheck",
        action="store_true",
        help="Repeat every clean dbt rebuild and compare grades",
    )
    args = cli.parse_args()
    prepare(args.root, args.destination, args.log, args.recheck)
