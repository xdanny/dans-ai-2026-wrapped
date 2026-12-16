"""Verify the Taxi evidence, the reviewed addition and the fixed input samples.

This program never opens a retail run folder. It can run before grading.
"""

import argparse
import shutil
import tempfile
from datetime import datetime
from pathlib import Path

from retail import export, grade, oracle, plan
from retail.restart import inputs, report, trial
from retail.runtime import august, lineage, review
from retail.runtime.results import usage


def teacher_material(root):
    teachers = plan.read(trial.HERE.parent / "runtime/teachers.json")
    runs = teachers["runs"]
    names = [r["run"] for r in runs]
    if names != list(review.NAMES) or teachers["effort"] != "high":
        raise ValueError("Check teacher IDs and effort")
    if max(datetime.fromisoformat(r["start"]) for r in runs) >= min(
        datetime.fromisoformat(r["finish"]) for r in runs
    ):
        raise ValueError("The ten teacher runs did not overlap")
    sources = lineage.teacher_inputs(teachers, root)
    projections = {name: review.project(root / name / "events.jsonl") for name in names}
    book = plan.read(trial.HERE.parent / "runtime/reviews.json")
    review.verify(book, projections)
    costs = {}
    for r in runs:
        name = r["run"]
        folder = root / name
        record = plan.read(folder / "submission.json")
        if (
            record["eventsSha256"] != r["eventsSha256"]
            or record["outputTokens"] != r["outputTokens"]
            or record["exit"] != 0
            or not r["passed"]
        ):
            raise ValueError("Unverified teacher record")
        counts = usage(folder, record, None)
        if not counts or counts["cached"] is None:
            raise ValueError("Missing teacher usage")
        costs[name] = counts
        note = book[name]
        if (
            note["attempt"] != 1
            or r["events"][note["command"]]["line"] != note["line"]
            or note["audit"]["effort"] != "xhigh"
            or note["audit"]["backend"] != "splash"
        ):
            raise ValueError("Unverified Quail anchor")
        r["review"] = {
            k: note[k]
            for k in (
                "line",
                "category",
                "recommendation",
                "projectionSha256",
                "reviewSha256",
                "audit",
            )
        }
    return {
        "teachers": runs,
        "teacherSources": sources,
        "teacherPrompt": teachers["prompt"],
        "teacherEffort": teachers["effort"],
        "setupUsage": {"teachers": costs},
        "quail": {
            "rows": {name: data[0] for name, data in projections.items()},
            "prefix": review.PREFIX,
            "suffix": review.SUFFIX,
            "instructions": [review.instruction(i) for i in range(len(review.BUDGETS))],
        },
    }


def taxi_support(replay):
    build = plan.read(plan.PROJECT / "pipeline/study/pilot/builds.json")
    attempt = build["pilot"]["attempts"][0]
    if not (
        attempt["accepted"] and attempt["receiptIntact"] and not attempt["timeout"]
    ):
        raise ValueError("Unverified timing example")
    # The original verifier writes a new test report beside the project.
    # Run it on a copy, preserving both the historical receipt and logs.
    with tempfile.TemporaryDirectory() as tmp:
        target = Path(tmp) / "taxi"
        shutil.copytree(replay, target, symlinks=True)
        record = august.public_record(target)
    return {
        "december": {
            "elapsedSeconds": attempt["elapsed_seconds"],
            "includingSetup": build["slotSeconds"],
        },
        "replay": record,
    }


def skill_material(design):
    decisions = plan.read(trial.HERE / "decisions.json")
    if decisions["digest"] != design["packetSha256"]:
        raise ValueError("Evidence packet differs")
    files = [
        "trace-extraction/SKILL.md",
        "trace-extraction/scripts/evidence.mjs",
        "trace-extraction/agents/openai.yaml",
    ]
    return {
        "plan": report.PIN,
        "budgetSeconds": design["budgetSeconds"],
        "models": design["models"],
        "prefix": design["prefix"],
        "mount": design["mount"],
        "skills": {
            k: {
                "sha256": h,
                "tokens": design["skillTokens"][k],
                "bodyTokens": design["bodyTokens"][k],
            }
            for k, h in design["skillSha256"].items()
        },
        "proposal": {
            "base": trial.SKILLS["base"].read_text(),
            "omit": plan.read(trial.HERE / "omit.json"),
            "decisions": decisions,
            "files": {
                **{f: grade.digest(trial.HERE / f) for f in files},
                "dbt-duckdb/SKILL.md": design["skillSha256"]["augmented"],
            },
        },
    }


def prepare(teachers, replay, destination):
    design, signature = trial.checked()
    if signature != report.PIN:
        raise ValueError("Unrecognized study")
    reference = oracle.expected(*oracle.load(inputs.SOURCE / inputs.SINGLE[0]))
    study = {
        **skill_material(design),
        **teacher_material(teachers),
        "taxi": taxi_support(replay),
        "cashbook": [[d.isoformat(), *s] for d, *s in reference["cashbook"]],
    }
    export.write(destination, "sources.json", study)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("teachers", type=Path)
    cli.add_argument("replay", type=Path)
    cli.add_argument("destination", type=Path)
    args = cli.parse_args()
    prepare(args.teachers, args.replay, args.destination)
