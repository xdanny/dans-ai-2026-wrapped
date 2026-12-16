"""Verify all runtime activations and prepare compact browser records. Never inspect partial scores."""

from __future__ import annotations

import argparse
import json
import math
import re
import statistics
import tempfile
from datetime import datetime, time
from pathlib import Path

from retail import analyze, experiment, export, oracle, plan
from retail.plan import read
from retail.runtime import extract, trial, long_trial
from retail.runtime.trial import ARMS


def study(registry=long_trial):
    design, sig = registry.checked()
    sources = read(extract.BUNDLE)
    skill = read(extract.DERIVED)
    manifest = read(plan.HERE / "data/manifest.json")["panels"]
    cashbook = oracle.expected(*oracle.load(plan.HERE / "data/2010-12-a"))["cashbook"]
    taxi = read(plan.HERE.parent / "pipeline/study/pilot/builds.json")
    attempt = taxi["pilot"]["attempts"][0]
    if not (attempt["accepted"] and attempt["receiptIntact"] and not attempt["timeout"]):
        raise ValueError("Unverified December Taxi example")
    data = {
        "panels": {
            k: {col: v[col] for col in ("start", "end", "rows")}
            for k, v in manifest.items()
        },
        "request": (plan.HERE / "brief/request.txt").read_text(),
        "assignment": (plan.HERE / "brief/assignment.md").read_text(),
        "questions": oracle.QUERIES,
        "schema": read(plan.HERE / "brief/tables.json"),
        "cashbook": [[d.isoformat(), *s] for d, *s in cashbook],
        "taxi": {"december": {
            "elapsedSeconds": attempt["elapsed_seconds"],
            "includingSetup": taxi["slotSeconds"],
        }},
        "teachers": sources["runs"],
        "teacherPrompt": sources["prompt"],
        "teacherEffort": sources["effort"],
        "steps": skill["steps"],
        "extraction": extract.INSTRUCTION.strip(),
        "extractionEffort": skill["effort"],
        "extractionInputSha256": skill["inputSha256"],
    }
    # Blind Quail comments are never part of Sol's input.
    reviews = read(trial.HERE / "reviews.json")
    if len(reviews) != len(data["teachers"]):
        raise ValueError("Unexpected Quail trace count")
    for teacher in data["teachers"]:
        r = reviews[teacher["run"]]
        if (
            r["attempt"] != 1
            or teacher["events"][r["command"]]["line"] != r["line"]
            or r["audit"]["effort"] != "xhigh"
            or r["audit"]["backend"] != "splash"
        ):
            raise ValueError("Quail review points to a different command")
        teacher["review"] = {
            k: r[k]
            for k in (
                "line",
                "category",
                "recommendation",
                "projectionSha256",
                "reviewSha256",
                "audit",
            )
        }
    data.update(
        plan=sig,
        budgetSeconds=design["budgetSeconds"],
        inputsAndGrader=design["originalInputsAndGrader"],
        order=[s["id"] for s in design["slots"]],
        prompts=design["requestHashes"],
        panels={k: data["panels"][k] for k in trial.PANELS},
        models=trial.MODELS,
        prefix=trial.PREFIX,
        mount=trial.MOUNT,
        skills={
            k: {
                "sha256": h,
                "tokens": design["skillTokens"],
                "bodyTokens": design["bodyTokens"],
            }
            for k, h in design["skillSha256"].items()
        },
        procedure=trial.SKILLS["skill"].read_text(),
        checklist=trial.SKILLS["general"].read_text(),
    )
    return data


def validate_verdict(v):
    if (
        v["pass"] is not analyze.expected_pass(v)
        or (v.get("portability") is not None) != v["pass"]
    ):
        raise ValueError("Inconsistent grade")


def summarize(rows, registry=long_trial):
    design, sig = registry.checked()
    if len(rows) != len(design["slots"]):
        raise ValueError("Missing or extra pilot rows")
    previous, index = None, {}
    for slot, r in zip(design["slots"], rows, strict=True):
        arm = slot["arm"]
        if (
            r["slot"] != slot
            or r["planSha256"] != sig
            or r["promptSha256"] != design["requestHashes"][arm]
        ):
            raise ValueError("Unexpected launch, input or order")
        start, finish = (datetime.fromisoformat(r[k]) for k in ("start", "finish"))
        if (
            start >= finish
            or (previous and previous > start)
            or type(r["exit"]) is not int
            or not math.isfinite(r["elapsed"])
            or r["elapsed"] <= 0
        ):
            raise ValueError("Invalid run timing")
        previous = finish
        v = r["verdict"]
        validate_verdict(v)
        index[slot["panel"], slot["rep"], arm] = v["pass"]
    panels = sorted({p for p, _, _ in index})
    groups = {}
    for arm in ARMS:
        sub = [r for r in rows if r["slot"]["arm"] == arm]
        passed = [r for r in sub if r["verdict"]["pass"]]
        groups[arm] = {
            "n": len(sub),
            "passed": len(passed),
            "byRep": [sum(index[p, rep, arm] for p in panels) for rep in (1, 2)],
            "flips": sum(index[p, 1, arm] != index[p, 2, arm] for p in panels),
            "portable": sum(r["verdict"]["portability"]["pass"] for r in passed),
            "timeouts": sum(r["exit"] == 124 for r in sub),
            "normalPasses": sum(r["exit"] == 0 for r in passed),
            "medianSeconds": statistics.median(r["elapsed"] for r in sub),
            "commands": sum(r["commands"] for r in sub),
        }
    comparisons = {
        arm: analyze.paired(
            [
                (index[p, rep, "skill"], index[p, rep, arm])
                for p in panels
                for rep in (1, 2)
            ]
        )
        for arm in ("base", "general", "sol")
    }
    return {"planSha256": sig, "groups": groups, "skillVersus": comparisons}


def verify_launch(folder, slot, design, record, used):
    req = read(folder / "request.json")
    if req["start"] != record["start"] or req["promptSha256"] != record["promptSha256"]:
        raise ValueError("Launch and submission differ")
    for field in ("client", "directory"):
        if req[field] in used:
            raise ValueError("Reused launch directory")
        used.add(req[field])
    args = req["command"]
    required = (
        "--ephemeral",
        "--ignore-user-config",
        'web_search="disabled"',
        "features.multi_agent=false",
    )
    for key, value in (
        ("model_context_window", design["context"]),
        ("model_auto_compact_token_limit", design["autoCompact"]),
        ("model_reasoning_effort", '"' + design["effort"][slot["arm"]] + '"'),
    ):
        if [x for x in args if x.startswith(key + "=")] != [f"{key}={value}"]:
            raise ValueError(f"Different {key}")
    if (
        not all(value in args for value in required)
        or args[args.index("--model") + 1] != design["models"][slot["arm"]]
        or args[args.index("--sandbox") + 1] != "workspace-write"
        or args[args.index("--cd") + 1] != req["directory"]
    ):
        raise ValueError("Unexpected agent settings")

    arm = slot["arm"]
    with tempfile.TemporaryDirectory() as tmp:
        expected = experiment.stage(Path(tmp) / "workspace", slot["panel"])
    if arm in trial.SKILLS:
        expected[trial.MOUNT] = design["skillSha256"][arm]
    if expected != read(folder / "receipt.json"):
        raise ValueError("Different staged brief, data, toolchain or skill")
    if arm in trial.SKILLS:
        observed = read(folder / "activation.json")
        return {
            "name": "dbt-duckdb",
            "loaded": True,
            "tokens": design["skillTokens"],
            "sha256": observed["skills"]["dbt-duckdb"],
            "httpStatus": observed["httpStatus"],
        }
    return None


def requests(logs):
    """Keep token counts, elapsed whole seconds and local cancellation status.

    Link the two records by request ID. A cancelled request can finish logging
    after the client exits and the next workspace opens.
    """

    def seconds(line):
        clock = time.fromisoformat(line[:8])
        return 3600 * clock.hour + 60 * clock.minute + clock.second

    result = {}
    for path in logs:
        key = None
        pending = {}
        for line in path.read_text(errors="replace").splitlines():
            match = re.search(r" (Start|Recorded) [0-9]+/16 ([^ ]+)", line)
            if match:
                key = match[2] if match[1] == "Start" else None
                if key:
                    result.setdefault(key, [])
            n = re.search(r"Started · request ([0-9]+) · input ([0-9,]+)", line)
            if n and key is not None:
                if n[1] in pending:
                    raise ValueError("Duplicate local request")
                if not re.search(r"· effort xhigh · thinking on(?:\s|$)", line):
                    raise ValueError("Splash did not confirm xhigh reasoning")
                info = {
                    "input": int(n[2].replace(",", "")),
                    "cached": None,
                    "output": None,
                    "cancelled": None,
                    "effort": "xhigh",
                }
                pending[n[1]] = (info, seconds(line))
                result[key].append(info)
            end = re.search(
                r"(Done|Cancelled) · request ([0-9]+) · input ([0-9,]+) .*?output ([0-9,]+)",
                line,
            )
            if end and end[2] in pending:
                info, start = pending.pop(end[2])
                if info["input"] != int(end[3].replace(",", "")):
                    raise ValueError("Input size changed within a request")
                cache = re.search(r"· cached ([0-9,]+)", line)
                if cache:
                    info["cached"] = int(cache[1].replace(",", ""))
                    if info["cached"] > info["input"]:
                        raise ValueError("Cached tokens exceed input tokens")
                info.update(
                    output=int(end[4].replace(",", "")),
                    cancelled=end[1] == "Cancelled",
                    seconds=(seconds(line) - start) % 86400,
                )
    return result


def usage(folder, record, local):
    """Audit the totals separately from scoring. Never export private events."""
    events = (folder / "events.jsonl").read_bytes()
    if plan.sha(events) != record["eventsSha256"]:
        raise ValueError("Usage event digest changed")
    turns = []
    for line in events.split(b"\n"):
        if not line:
            continue
        try:
            event = json.loads(line)
        except ValueError:
            if record["exit"] == 124:
                continue  # Codex may have been stopped mid-line.
            raise
        if event.get("type") == "turn.completed" and event.get("usage"):
            turns.append(event["usage"])

    def total(rows, field):
        counts = [row.get(field) for row in rows]
        if not counts or None in counts:
            return None
        if any(type(n) is not int or n < 0 for n in counts):
            raise ValueError("Invalid token count")
        return sum(counts)

    reported = {
        "input": total(turns, "input_tokens"),
        "cached": total(turns, "cached_input_tokens"),
        "output": total(turns, "output_tokens"),
        "reasoning": total(turns, "reasoning_output_tokens"),
    }
    if (
        reported["input"] != record["inputTokens"]
        or reported["output"] != record["outputTokens"]
    ):
        raise ValueError("Codex usage differs from the submission")
    if local:
        observed = {k: total(local, k) for k in ("input", "cached", "output")}
        if any(v is None for v in observed.values()):
            raise ValueError("Incomplete Splash token counts")
        if any(reported[k] != v for k, v in observed.items() if turns):
            raise ValueError("Codex and Splash usage disagree")
        reported.update(observed)
    if not local and not turns:
        return None
    for part, whole in (("cached", "input"), ("reasoning", "output")):
        if reported[whole] is None or (
            reported[part] is not None and reported[part] > reported[whole]
        ):
            raise ValueError("Inconsistent token counts")
    reported["source"] = (
        "codex+splash" if turns and local else "splash" if local else "codex"
    )
    return reported


def startup_usage(root, teachers):
    """Meter the ten hosted Taxi jobs and the separate distillation once."""
    jobs = {}
    for teacher in teachers:
        folder = root / teacher["run"]
        record = read(folder / "submission.json")
        if (
            record["eventsSha256"] != teacher["eventsSha256"]
            or record["outputTokens"] != teacher["outputTokens"]
            or record["exit"] != 0
        ):
            raise ValueError("Unexpected teacher receipt")
        counts = usage(folder, record, None)
        if not counts or counts["cached"] is None:
            raise ValueError("Missing teacher usage")
        jobs[teacher["run"]] = counts
    distill = read(extract.DERIVED)["usage"]
    return {
        "teachers": jobs,
        "distillation": {
            "input": distill["input_tokens"],
            "cached": distill["cached_input_tokens"],
            "output": distill["output_tokens"],
            "reasoning": distill["reasoning_output_tokens"],
            "source": "codex",
        },
    }


def prepare(root, destination, logs=(), august=None, registry=long_trial, teachers=None):
    design, sig = registry.checked()
    if sig != long_trial.checked()[1] or design["budgetSeconds"] != 900:
        raise ValueError("The browser export requires the registered 15-minute study")
    slots = design["slots"]
    setup = read(root / "setup.json")
    if (
        setup["planSha256"] != sig
        or setup["tokens"] != [design["skillTokens"]] * 2
        or setup["bodyTokens"] != [design["bodyTokens"]] * 2
        or any(
            setup[k] != design[k]
            for k in ("models", "context", "autoCompact", "effort")
        )
    ):
        raise ValueError("Different model, context or skill sizes")
    if any(
        setup[k] != design[k]
        for k in ("parentPlanSha256", "budgetSeconds", "checkpointSeconds")
    ):
        raise ValueError("Unexpected time budget or registration")
    folders = [root / "runs" / s["id"] for s in slots]
    if not all((folder / "run.json").is_file() for folder in folders) or set(
        folders
    ) != set((root / "runs").iterdir()):
        raise ValueError("Pilot incomplete or unknown launches. No scores exported.")
    rows = [read(folder / "run.json") for folder in folders]
    scores = summarize(rows, registry)
    attempts, commands, used = [], {}, set()
    sizes = requests(logs)
    for folder, slot, row in zip(folders, slots, rows, strict=True):
        record = registry.verify(folder, slot, sig)
        activation = verify_launch(folder, slot, design, row, used)
        attempt, actions = export.extract(folder, row)
        # Retain only public, fixed error categories. Never publish raw dbt logs.
        if not attempt["verdict"].get("clean", {}).get("pass"):
            log = folder / "fresh.log"
            raw = log.read_text(errors="replace") if log.is_file() else ""
            if re.search(r'Cannot open file "exports/\w+\.parquet": No such file or directory', raw):
                attempt["rebuildIssue"] = "missing_export_directory"
            elif 'syntax error at or near "!"' in raw and "!mkdir -p exports" in raw:
                attempt["rebuildIssue"] = "shell_in_sql"
        if registry.verify_grades(folder, record) != read(folder / "grades.json"):
            raise ValueError("The archived grades changed")
        # Bind every row to the final submission. Earlier observations stay private.
        if record["planSha256"] != sig:
            raise ValueError("Unexpected final submission plan")
        for key in ("projectSha256", "eventsSha256", "planSha256"):
            attempt[key] = record[key]
        attempt["buildChain"] = any(
            action["exit"] == 0
            and re.search(r"\bdbt\s+build\b[^\n]*?&&", action["command"])
            for action in actions
        )
        attempt["effort"] = design["effort"][slot["arm"]]
        attempt["activation"] = activation
        attempt["promptSha256"] = row["promptSha256"]
        if logs:
            lengths = sizes[slot["id"]]
            if bool(lengths) != (slot["arm"] != "sol"):
                raise ValueError("Cannot attribute local prompt sizes")
            attempt["localRequests"] = lengths or None
        attempt["usage"] = usage(folder, record, attempt.get("localRequests"))
        attempts.append(attempt)
        commands[slot["id"]] = actions
    data = study(registry)
    if teachers:
        data["setupUsage"] = startup_usage(teachers, data["teachers"])
    setup = {key: value for key, value in setup.items()
             if key not in {"checkpointSeconds", "parentPlanSha256"}}
    if august:
        from retail.runtime.august import public_record

        data["taxi"]["replay"] = public_record(august)
    export.write(
        destination,
        "results.json",
        {"setup": setup, "scores": scores, "runs": attempts},
    )
    export.write(destination, "traces.json", commands)
    data["evidenceSha256"] = {
        name: plan.sha((destination / (name + ".json")).read_bytes())
        for name in ("results", "traces")
    }
    export.write(destination, "study.json", data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--august", type=Path)
    parser.add_argument("--teachers", type=Path, help="Ten teacher workspaces for the one-time token totals")
    parser.add_argument("--log", action="append", type=Path, default=[])
    args = parser.parse_args()
    prepare(args.source, args.destination, args.log, args.august, teachers=args.teachers)
