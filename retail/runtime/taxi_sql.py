"""Rebuild August's public dbt project and package its 300-trip DuckDB tables."""

from __future__ import annotations

import argparse
import json
import shutil
import tempfile
from pathlib import Path

import duckdb

from pipeline import recheck
from retail import grade
from retail.runtime import august

ID = "taxi-august"
EXAMPLES = [
    {
        "id": "busy",
        "name": "Busy hours",
        "question": "Busiest pickup hours by zone",
        "note": "Trips with the same count sort by revenue, then zone and hour.",
    },
    {
        "id": "routes",
        "name": "Slow routes",
        "question": "Longest average trips per day and route",
        "note": "The contract only includes routes with at least two trips that day.",
    },
    {
        "id": "quarantine",
        "name": "Quarantine",
        "question": "Why did the pipeline reject five trips?",
        "chart": ["reason", "row_count"],
        "note": "Each rejected trip has one reason. Two had invalid durations.",
    },
]


def rebuild(work):
    august.stage(work)
    for name in ("dbt_project.yml", "profiles.yml"):
        shutil.copyfile(august.EXAMPLE / name, work / name)
    for name in ("macros", "models", "tests"):
        shutil.copytree(august.EXAMPLE / name, work / name)
    if grade.run_build(work, work.parent / "archive.log") != 0:
        raise ValueError("Archived dbt project failed to build")
    (work / "exports").mkdir()
    with duckdb.connect(str(work / "serving.duckdb"), read_only=True) as db:
        for t in recheck.REQUIRED_TABLES:
            db.table(t).to_parquet(str(work / "exports" / f"{t}.parquet"))
    recheck.frozen_inputs(work, work / "workspace-receipt.json")
    report = recheck.snapshot(work)
    if (
        not report["pass"]
        or report["raw"] != 300
        or report["accepted"] != 295
        or report["quarantined"] != 5
    ):
        raise ValueError("The archived build differs from the original contract")
    return report


def build(dest):
    dest.mkdir(exist_ok=True, parents=True)
    file = dest / f"{ID}.duckdb"
    if file.exists():
        raise FileExistsError(file)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp).resolve() / "archive"
        results = rebuild(work)
        questions = recheck.parse_questions(work / "model-inputs/analyst-questions.sql")
        tables = [*recheck.REQUIRED_TABLES, "taxi_trips", "taxi_zones"]
        with duckdb.connect(str(file), config={"threads": 1, "default_block_size": 32768}) as db:
            db.execute("SET disabled_compression_methods='fsst'")
            for t in tables:
                if t == "taxi_zones":
                    relation = db.read_csv(str(work / "input/taxi_zones.csv"))
                else:
                    source = work / ("input" if t == "taxi_trips" else "exports")
                    relation = db.read_parquet(str(source / f"{t}.parquet"))
                relation.order("ALL").create(t)
            examples = []
            for (name, sql), example in zip(questions, EXAMPLES, strict=True):
                rows = json.loads(
                    json.dumps(db.execute(sql).fetchall(), default=recheck.json_default)
                )
                if rows != results["queries"][name]["rows"]:
                    raise ValueError("The database changed an analyst answer")
                examples.append({**example, "sql": sql + ";"})
    item = {
        "id": ID,
        "title": "Taxi · August task · 300 trips",
        "source": "I rebuilt the August Qwen3.8 project on its original 300 synthetic trips. "
        "It accepted 295 and quarantined five. These are the three original analyst queries.",
        "link": "../transfer/#taxi",
        "linkLabel": "Compare the Taxi runs",
        "file": file.name,
        "sha256": grade.digest(file),
        "tables": tables,
        "examples": examples,
    }
    (dest / f"{ID}.json").write_text(json.dumps(item, indent=2, ensure_ascii=False) + "\n")
    print(file.name, item["sha256"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    build(parser.parse_args().destination)
