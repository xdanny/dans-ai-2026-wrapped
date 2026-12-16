"""Verify the frozen 16-run experiment and export only public browser records."""

import argparse
import re
import statistics
import tempfile
from pathlib import Path

from retail import analyze, export, grade, plan
from retail.incremental import grader, inputs, trial
from retail.runtime import results

PIN = "0bda8133bef57fbdc7530928301b2cddeb52e8178333f5becf8e3dc642747bf2"


def study(design):
    brief = inputs.HERE / "brief"
    preflight = plan.read(inputs.HERE / "preflight.json")
    return {
        "plan": PIN,
        "sourcePlan": trial.BASELINE,
        "budgetSeconds": trial.LIMIT,
        "order": [s["id"] for s in design["slots"]],
        "prompts": design["requestHashes"],
        "request": (brief / "request.txt").read_text(),
        "assignment": (brief / "assignment.md").read_text(),
        "schema": plan.read(brief / "tables.json"),
        "questions": (brief / "questions.sql").read_text(),
        "panels": {
            name: {
                "start": preflight[name]["first"],
                "end": preflight[name]["last"],
                "rows": preflight[name]["steps"]["initial"]["delivered"],
                "sales": preflight[name]["sourceSales"],
                "steps": preflight[name]["steps"],
            }
            for name in inputs.PANELS
        },
    }


def scores(runs):
    if len(runs) != 16:
        raise ValueError("Incomplete trial")
    index = {(r["panel"], r["rep"], r["arm"]): r for r in runs}
    groups = {}
    for arm in trial.runtime.ARMS:
        sub = [index[p, rep, arm] for p in inputs.PANELS for rep in (1, 2)]
        passed = [r for r in sub if r["pass"]]
        grades = [r["verdict"] for r in sub]
        groups[arm] = {
            "n": len(sub),
            "passed": len(passed),
            "byRep": [
                sum(index[p, rep, arm]["pass"] for p in inputs.PANELS) for rep in (1, 2)
            ],
            "flips": sum(
                index[p, 1, arm]["pass"] != index[p, 2, arm]["pass"]
                for p in inputs.PANELS
            ),
            "submitted": sum(
                all(
                    v.get(key, {}).get("pass") is True
                    for key in ("submitted", "exports")
                )
                and v.get("intact") is True
                for v in grades
            ),
            "stages": {
                key: sum(
                    v.get("stages", {}).get(key, {}).get("pass") is True for v in grades
                )
                for key in inputs.STEPS
            },
            "timeouts": sum(r["exit"] == 124 for r in sub),
            "normalPasses": sum(r["exit"] == 0 for r in passed),
            "medianSeconds": statistics.median(r["elapsed"] for r in sub),
            "commands": sum(r["commands"] for r in sub),
        }
    comparisons = {
        arm: analyze.paired(
            [
                (index[p, rep, "skill"]["pass"], index[p, rep, arm]["pass"])
                for p in inputs.PANELS
                for rep in (1, 2)
            ]
        )
        for arm in ("base", "general", "sol")
    }
    return {"planSha256": PIN, "groups": groups, "skillVersus": comparisons}


def load_grade(folder, receipt, recheck):
    path = folder / "run.json"
    if plan.read(folder / "grades.json") != {"run.json": grade.digest(path)}:
        raise ValueError("Archived grade changed")
    run = plan.read(path)
    verdict = run.pop("verdict")
    if run != receipt or grader.accepted(verdict) is not verdict["pass"]:
        raise ValueError("Grade differs from the submission")
    if recheck:
        with tempfile.TemporaryDirectory() as tmp:
            replay = grader.assess(
                folder / "project",
                receipt["slot"]["panel"],
                plan.read(folder / "receipt.json"),
                Path(tmp),
            )
        if replay != verdict:
            raise ValueError("Independent rebuild differs for " + folder.name)
        print("Verified", receipt["slot"]["sequence"], "of 16", flush=True)
    return verdict


def attempt(folder, record, design, calls, recheck):
    slot = record["slot"]
    arm = slot["arm"]
    verdict = load_grade(folder, record, recheck)
    raw = (folder / "events.jsonl").read_bytes()
    actions, parser = export.project(raw, record["exit"] == 124)
    if len(actions) != record["commands"]:
        raise ValueError("Wrong number of command events")
    local = arm != "sol"
    if bool(calls) != local:
        raise ValueError("Unexpected local request history")
    if any(c["effort"] != "xhigh" or c["cancelled"] is None for c in calls):
        raise ValueError("Missing or incomplete inference receipt")
    if max((c["input"] for c in calls), default=0) >= design["autoCompact"]:
        raise ValueError("Check skill retention after compaction")
    activation = None
    if arm in trial.runtime.SKILLS:
        observed = plan.read(folder / "activation.json")
        activation = {
            "name": "dbt-duckdb",
            "loaded": True,
            "tokens": design["skillTokens"],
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
    )
    row = {
        **slot,
        **{key: record[key] for key in captured},
        "pass": verdict["pass"],
        "verdict": export.report(verdict),
        "parser": parser,
        "buildChain": any(
            action["exit"] == 0
            and re.search(r"\bdbt\s+build\b[^\n]*?&&", action["command"])
            for action in actions
        ),
        "effort": design["effort"][arm],
        "activation": activation,
        "localRequests": calls or None,
        "usage": results.usage(folder, record, calls),
    }
    return row, actions


def prepare(root, destination, logs, recheck=False):
    design, signature = trial.checked()
    if signature != PIN or design["sourcePlanSha256"] != trial.BASELINE:
        raise ValueError("Unrecognized study")
    rows = trial.complete(root)
    setup = plan.read(root / "setup.json")
    expected = {
        key: design[key]
        for key in ("effort", "context", "autoCompact", "models", "budgetSeconds")
    }
    expected.update(
        tokens=[design["skillTokens"]] * 2,
        bodyTokens=[design["bodyTokens"]] * 2,
        codex="codex-cli 0.177.4",
        splash="1.8.0",
        planSha256=PIN,
    )
    if setup != expected:
        raise ValueError("Runtime settings differ")
    data = study(design)
    counts = results.requests(logs)
    if set(counts) != set(data["order"]):
        raise ValueError("Incorrect inference logs")
    runs, traces = [], {}
    for folder, record in rows:
        row, commands = attempt(folder, record, design, counts[folder.name], recheck)
        runs.append(row)
        traces[folder.name] = commands
    report = {"study": data, "setup": setup, "runs": runs, "scores": scores(runs)}
    export.write(destination, "incremental-traces.json", traces)
    data["tracesSha256"] = grade.digest(destination / "incremental-traces.json")
    export.write(destination, "incremental.json", report)
    (destination / "incremental-plan.json").write_bytes(trial.REGISTRATION.read_bytes())


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root", type=Path)
    cli.add_argument("destination", type=Path)
    cli.add_argument("--log", action="append", required=True, type=Path)
    cli.add_argument(
        "--recheck",
        action="store_true",
        help="Repeat all 64 dbt delivery steps in clean directories",
    )
    args = cli.parse_args()
    prepare(args.root, args.destination, args.log, args.recheck)
