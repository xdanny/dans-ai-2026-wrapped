"""Launch ten independent high-effort Sol teachers on the original 1,000-trip task."""

import argparse
import shutil
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from codex_taxi_distillation_demo.workspace import build_prompt, prepare_run_workspace

from pipeline import recheck
from retail import experiment, grade, plan
from retail.runtime import august, harness
from retail.runtime.trial import temporary_build

NAMES = tuple(f"sol-{i:02}" for i in range(1, 11))
PROMPT = build_prompt(use_distilled_skill=False)
SOURCE = august.TAXI / "examples/terra/input"


def stage(work):
    receipt = prepare_run_workspace(work, root=august.TAXI, dataset=SOURCE)
    if (
        receipt["selectedSkills"] != ["dbt-data-product", "duckdb-analysis"]
        or plan.read(work / "input/dataset-manifest.json")["files"][
            "taxi_trips.parquet"
        ]["rows"]
        != 1000
    ):
        raise ValueError("Unexpected Taxi teaching input")
    return receipt


def launch(folder):
    folder.mkdir()
    with (
        temporary_build() as tmp,
        tempfile.TemporaryDirectory(prefix="taxi-client-") as home,
    ):
        work = Path(tmp) / "workspace"
        receipt = stage(work)
        experiment.write(folder / "receipt.json", receipt)
        print(
            experiment.timestamp(),
            "Starting",
            folder.name,
            harness.SOL_EFFORT,
            flush=True,
        )
        record = harness.invoke(
            folder, work, Path(home), plan.SOL, PROMPT, {}, 900, None
        )
        shutil.copytree(
            work,
            folder / "project",
            symlinks=True,
            ignore=shutil.ignore_patterns(
                ".git", ".venv", "__pycache__", "logs", "*.log"
            ),
        )
        experiment.write(folder / "submission.json", record)
        print(
            experiment.timestamp(),
            "Recorded",
            folder.name,
            record["elapsed"],
            record["commands"],
            flush=True,
        )


def validate(folder):
    req = plan.read(folder / "request.json")
    record = plan.read(folder / "submission.json")
    cmd = req["command"]
    if (
        cmd[cmd.index("--model") + 1] != plan.SOL
        or [a for a in cmd if a.startswith("model_reasoning_effort=")]
        != ['model_reasoning_effort="high"']
        or not {
            "--ephemeral",
            "--ignore-user-config",
            'web_search="disabled"',
            "features.multi_agent=false",
        }
        <= set(cmd)
        or req["promptSha256"] != plan.sha(PROMPT.encode())
        or record["promptSha256"] != req["promptSha256"]
        or record["eventsSha256"] != grade.digest(folder / "events.jsonl")
    ):
        raise ValueError("Unverified teacher invocation")
    with temporary_build() as tmp:
        if stage(Path(tmp) / "workspace") != plan.read(folder / "receipt.json"):
            raise ValueError("Different staged project")
    work = folder / "project"
    recheck.frozen_inputs(work, folder / "receipt.json")
    verdict = august.verify_project(folder)
    audit = recheck.snapshot(work)
    if (
        not verdict["accepted"]
        or not audit["pass"]
        or (audit["raw"], audit["accepted"], audit["quarantined"]) != (1000, 995, 5)
    ):
        raise ValueError("Check teacher output " + folder.name)
    print(
        "Verified",
        folder.name,
        "five tables, five exports and three answers",
        flush=True,
    )


def run(root, verify_only):
    if harness.effort_for(plan.SOL) != "high":
        raise ValueError("All teachers require Sol high")
    if not verify_only:
        root.mkdir(parents=True, exist_ok=False)
        with ThreadPoolExecutor(max_workers=10) as pool:
            list(pool.map(launch, [root / n for n in NAMES]))
    if set(root.iterdir()) != {root / n for n in NAMES}:
        raise ValueError("Expected ten separate submissions")
    for key in ["directory", "client"]:
        if len({plan.read(root / n / "request.json")[key] for n in NAMES}) != len(
            NAMES
        ):
            raise ValueError("A directory was reused")
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(validate, [root / n for n in NAMES]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    run(args.folder.resolve(), args.verify_only)
