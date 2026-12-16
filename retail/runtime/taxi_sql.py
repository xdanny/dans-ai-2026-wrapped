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


def add_replay(db, folder, tables, examples):
    """Include just the five contract outputs from a verified Qwen4 run."""
    record = august.public_record(folder)
    if (
        not record["audit"]
        or record["inputReceiptSha256"] != august.RECORD["inputReceiptSha256"]
    ):
        raise ValueError("The submitted data did not pass the independent August audit")
    selects = []
    for name in recheck.REQUIRED_TABLES:
        # Match columns by name. Do not copy arbitrary columns from agent workspaces.
        columns = ", ".join(recheck.quoted(c) for c in db.table(name).columns)
        path = folder / "project" / "exports" / f"{name}.parquet"
        if not path.resolve().is_relative_to((folder / "project").resolve()):
            raise ValueError("Unexpected export path")
        replay = "qwen4_" + name
        db.read_parquet(str(path)).project(columns).order("ALL").create(replay)
        tables.append(replay)
        selects.append(
            f"SELECT '{name}' AS model,\n"
            f"  (SELECT count(*) FROM {name}) AS august_rows,\n"
            f"  (SELECT count(*) FROM {replay}) AS replay_rows,\n"
            f"  (SELECT count(*) FROM (FROM {name} EXCEPT ALL FROM {replay})) AS august_only,\n"
            f"  (SELECT count(*) FROM (FROM {replay} EXCEPT ALL FROM {name})) AS replay_only"
        )
    sql = "\nUNION ALL\n".join(selects) + "\nORDER BY model;"
    rows = db.execute(sql).fetchall()
    if len(rows) != len(recheck.REQUIRED_TABLES) or any(
        row[1] != row[2] for row in rows
    ):
        raise ValueError("Unexpected number of replay rows")
    examples.append(
        {
            "id": "compare",
            "name": "Compare runs",
            "question": "Qwen3.8 and Qwen4 on the same 300 trips",
            "note": "The last two columns count rows unique to each version. EXCEPT ALL preserves "
            "duplicates. A changed value counts once on each side. DuckDB compares the same "
            "columns in both directions.",
            "sql": sql,
        }
    )


def build(dest, replay=None):
    dest.mkdir(exist_ok=True, parents=True)
    file = dest / f"{ID}.duckdb"
    if file.exists():
        raise FileExistsError(file)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp).resolve() / "archive"
        results = rebuild(work)
        questions = recheck.parse_questions(work / "model-inputs/analyst-questions.sql")
        tables = [*recheck.REQUIRED_TABLES, "taxi_trips", "taxi_zones"]
        with duckdb.connect(
            str(file), config={"threads": 1, "default_block_size": 32768}
        ) as db:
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
            if replay:
                add_replay(db, replay.resolve(), tables, examples)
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
    if replay:
        item["source"] = (
            "The original table names refer to the rebuilt Qwen3.8 project. "
            "The qwen4_ tables contain the matching columns from Qwen4’s five Parquet exports. "
            "Both workspaces contained the same 300 trips and three skills."
        )
    (dest / f"{ID}.json").write_text(
        json.dumps(item, indent=2, ensure_ascii=False) + "\n"
    )
    print(file.name, item["sha256"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--replay", type=Path)
    args = parser.parse_args()
    build(args.destination, args.replay)
