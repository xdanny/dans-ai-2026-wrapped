"""Extract only single-file SELECTs that match their submitted physical tables.

The reference project has a different purpose. A faithful SQL replay may
reproduce a wrong answer. The grader checks the full dbt project separately.
"""

import argparse
import csv
import json
import tempfile
from pathlib import Path

import duckdb

from retail import export, grade, plan
from retail.restart import inputs, report, trial
from retail.runtime import compile_missing, model_replay


def submitted(project, panel, design, output, reasons, rebuilt):
    source = inputs.SOURCE / panel
    hashes = {
        file: design["files"][f"retail/restart/data/{panel}/{file}"]
        for file in ("lines.parquet", "period.csv")
    }
    model_replay.extract(
        project, panel, output, reasons, rebuilt, source=source, hashes=hashes
    )


def extract(root, destination):
    design, signature = trial.checked()
    if signature != report.PIN:
        raise ValueError("Unexpected registration")
    records = trial.complete(root.resolve(strict=True))
    if any(r["scopeFlags"]["hidden"] for _, r in records):
        raise ValueError("Possible access to hidden study files")
    public, diagnostics = {}, {}
    for folder, record in records:
        v = report.load_grade(folder, record, False)
        if record["slot"]["task"] != "single":
            continue
        name = folder.name
        project = folder / "project"
        panel = record["slot"]["panel"]
        public[name], diagnostics[name] = {}, {}
        if (
            v.get("intact") is not True
            or not grade.verify_files(project, plan.read(folder / "receipt.json"))
            or project.is_symlink()
            or any(p.is_symlink() for p in project.rglob("*"))
        ):
            diagnostics[name]["project"] = "Inputs changed or unsupported links"
            continue
        with tempfile.TemporaryDirectory() as tmp:
            rebuilt = None
            if not (project / "target/manifest.json").exists() and v.get(
                "clean", {}
            ).get("pass"):
                compile_missing.recover_manifest(
                    folder, Path(tmp), inputs.SOURCE / panel
                )
                rebuilt = Path(tmp).resolve() / (name + ".json")
            try:
                submitted(
                    project, panel, design, public[name], diagnostics[name], rebuilt
                )
            except (
                model_replay.Omit,
                duckdb.Error,
                OSError,
                ValueError,
                KeyError,
                TypeError,
                IndexError,
                AttributeError,
                OverflowError,
                csv.Error,
            ) as e:
                diagnostics[name]["project"] = (
                    str(e) if isinstance(e, model_replay.Omit) else type(e).__name__
                )
    if set(public) != {s["id"] for s in design["slots"] if s["task"] == "single"}:
        raise ValueError("Missing or unexpected single-file submission")
    projects = {
        folder.name: record["projectSha256"]
        for folder, record in records
        if folder.name in public
    }
    # Bind each SQL projection to the exact project used to make it.
    export.write(
        destination,
        "submitted.json",
        {"planSha256": signature, "projectSha256": projects, "models": public},
    )
    (destination / "private-diagnostics.json").write_text(
        json.dumps(diagnostics, indent=2) + "\n"
    )
    print(
        sum(map(len, public.values())),
        "validated queries from",
        len(public),
        "attempts",
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root", type=Path)
    cli.add_argument("destination", type=Path)
    args = cli.parse_args()
    extract(args.root, args.destination)
