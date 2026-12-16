"""Assemble the registered reports and reference data for the static browser app.

The output directory contains only public records. The website itself is
built from the numbered chapter folders and a separate SHA-256 inventory.
"""

import argparse
import json
import shutil
from pathlib import Path

from retail import export, grade, plan
from retail.restart import inputs, report, trial

TAXI = ("taxi", "taxi-august")
REFERENCE = ("retail", "retail-2011-12-b", "deliveries", "deliveries-d")


def reference_catalog(single, incremental, taxi_catalog, sources):
    """Combine the four samples with the two separate historical demonstrations."""
    catalog = [
        *plan.read(single / "catalog.json"),
        *plan.read(incremental / "catalog.json"),
    ]
    if tuple(r["id"] for r in catalog) != REFERENCE:
        raise ValueError("Check December reference sample IDs")
    if tuple(r["period"] for r in catalog[:2]) != inputs.SINGLE:
        raise ValueError("Check December single-file schemas")
    for d, parent in zip(
        catalog, [single, single, incremental, incremental], strict=True
    ):
        if "pilot" in d or d["sha256"] != grade.digest(parent / d["file"]):
            raise ValueError("Use the original output of each reference builder")
    taxi = [r for r in plan.read(taxi_catalog) if r["id"] in TAXI]
    if tuple(r["id"] for r in taxi) != TAXI:
        raise ValueError("Missing or repeated Taxi records")
    teachers = {r["run"]: r for r in sources["teachers"]}
    if set(taxi[0]["teachers"]) != set(teachers):
        raise ValueError("Different Taxi teachers")
    for name, item in taxi[0]["teachers"].items():
        line = teachers[name]["review"]["line"]
        item["trace"] = f"?teacher={name}&line={line}#traces"
    return catalog + taxi


def compact(data):
    return json.dumps(
        data, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode()


def add_models(catalog, sources, records):
    replays = plan.read(records / "submitted.json")
    projects = {
        s["id"]: s["projectSha256"] for s in plan.read(records / "results.json")["runs"]
    }
    if replays["planSha256"] != report.PIN or replays["projectSha256"] != projects:
        raise ValueError("Submitted SQL is from a different cohort")
    submitted = replays["models"]
    design = plan.read(records / "plan.json")
    slots = [slot for slot in design["slots"] if slot["task"] == "single"]
    if {s["id"] for s in slots} != set(submitted):
        raise ValueError("Wrong set of submitted SQL projects")
    sources["browserModels"] = {k: list(v) for k, v in submitted.items()}
    sources["replaySha256"] = {
        k: plan.sha(compact([projects[k], v])) for k, v in submitted.items()
    }
    for d in catalog[:2]:
        d["pilot"] = {
            "budgetSeconds": design["budgetSeconds"],
            "planSha256": report.PIN,
            "projectSha256": {
                s["id"]: projects[s["id"]] for s in slots if s["panel"] == d["period"]
            },
            "submissions": {
                s["id"]: submitted[s["id"]] for s in slots if s["panel"] == d["period"]
            },
        }


def add_reports(sources, records, dest):
    if (records / "plan.json").read_bytes() != trial.REGISTRATION.read_bytes():
        raise ValueError("Mismatched registration")
    design, signature = trial.checked()
    if signature != report.PIN or sources["plan"] != signature:
        raise ValueError("Wrong plan hash")
    sources["evidenceSha256"] = {}
    for task, (filename, tracefile) in report.ARTIFACTS.items():
        data = plan.read(records / filename)
        info = data["study"]
        if (
            info["task"] != task
            or info["plan"] != signature
            or data["setup"] != report.settings(design)
        ):
            raise ValueError("Wrong settings")
        if data["scores"] != report.scores(task, data["runs"]):
            raise ValueError("Incorrect paired results")
        if info["tracesSha256"] != grade.digest(records / tracefile):
            raise ValueError("Changed command excerpts")
        for file in (filename, tracefile):
            sources["evidenceSha256"][Path(file).stem] = grade.digest(records / file)
            shutil.copyfile(records / file, dest / file)
    shutil.copyfile(records / "plan.json", dest / "plan.json")


def assemble(records, single, incremental, taxi_catalog, dest):
    sources = plan.read(records / "sources.json")
    catalog = reference_catalog(single, incremental, taxi_catalog, sources)
    dest.mkdir(exist_ok=False, parents=True)
    add_reports(sources, records, dest)
    add_models(catalog, sources, records)
    export.write(dest, "study.json", sources)
    export.write(dest / "sql", "catalog.json", catalog)
    db = dest / "data"
    db.mkdir()
    for parent, file in [
        (single, "pilot.duckdb"),
        (incremental, "deliveries.duckdb"),
        (incremental, "deliveries-d.duckdb"),
    ]:
        shutil.copyfile(parent / file, db / file)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "records", type=Path, help="Verified report, sources and SQL replay outputs"
    )
    cli.add_argument("single", type=Path, help="single_browser output")
    cli.add_argument("incremental", type=Path, help="delivery_browser output")
    cli.add_argument(
        "taxi_catalog",
        type=Path,
        help="Published workbench catalog containing both Taxi entries",
    )
    cli.add_argument("destination", type=Path)
    args = cli.parse_args()
    assemble(
        args.records, args.single, args.incremental, args.taxi_catalog, args.destination
    )
