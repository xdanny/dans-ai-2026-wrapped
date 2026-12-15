"""Show that every held-out input admits a verified build using fixed reference code."""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import shutil
import tempfile
from pathlib import Path

import duckdb

import recheck
from codex_taxi_distillation_demo.domain import write_json
from codex_taxi_distillation_demo.verify import REQUIRED_TABLES, run_outside_dbt, verify_candidate

HERE = Path(__file__).parent.resolve()


def try_input(data: Path) -> dict:
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "build"
        shutil.copytree(
            HERE / "examples" / "terra",
            path,
            ignore=shutil.ignore_patterns(
                "input", "target", "logs", "exports", "serving.duckdb", "evidence", ".codex"
            ),
        )
        shutil.copytree(data, path / "input")
        # The archived project assumes every valid trip crosses a minute boundary.
        # Probe it unmodified, then change just the two affected dbt data tests in the copy.
        archived = run_outside_dbt(path)
        message = re.sub(r"\x1b\[[0-9;]*m", "", archived["evidence"].get("stdoutTail", ""))
        failures = re.findall(r"in test ([a-z0-9_]+)", message)
        original_tests = {"archivedPass": archived["pass"], "failedTests": failures}
        schema = path / "models" / "schema.yml"
        before = schema.read_text()
        assert before.count('expression: "> 0"') == 2
        schema.write_text(before.replace('expression: "> 0"', 'expression: ">= 0"'))
        shutil.rmtree(path / "target", ignore_errors=True)
        (path / "serving.duckdb").unlink(missing_ok=True)
        result = run_outside_dbt(path)
        if not result["pass"]:
            return dict(id=data.name, accepted=False, failure=result, **original_tests)
        (path / "exports").mkdir(exist_ok=True)
        with duckdb.connect(str(path / "serving.duckdb"), read_only=True) as db:
            for t in REQUIRED_TABLES:
                db.execute(
                    f"COPY (SELECT * FROM {t} ORDER BY ALL) TO ? (FORMAT PARQUET)",
                    [str(path / "exports" / f"{t}.parquet")],
                )
        original = verify_candidate(path)
        audit = recheck.check_candidate(path, rebuild=False)
        return {
            **original_tests,
            "id": data.name,
            "accepted": original["accepted"] and audit["pass"],
            "failures": [f["name"] for f in original["findings"] if not f["pass"]],
            "errors": audit["errors"],
            "accounting": next(
                (
                    f["evidence"]
                    for f in original["findings"]
                    if f["name"] == "every input row is accounted for"
                ),
                None,
            ),
        }


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--out", type=Path, required=True)
    cli.add_argument("--workers", type=int, choices=range(1, 5), default=2)
    args = cli.parse_args()
    os.environ["DBT_SEND_ANONYMOUS_USAGE_STATS"] = "false"
    folders = sorted(p for p in (HERE / "study" / "heldout").iterdir() if p.is_dir())
    assert len(folders) == 24
    records = []
    with concurrent.futures.ThreadPoolExecutor(args.workers) as pool:
        for record in pool.map(try_input, folders):
            print(json.dumps(record, default=str)[:350], flush=True)
            records.append(record)
    write_json(args.out, records)
    if not all(r["accepted"] for r in records):
        raise SystemExit("Some reference products did not pass.")


if __name__ == "__main__":
    main()
