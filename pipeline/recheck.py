"""Recheck Taxi products with no model or external datasets.

From pipeline/: uv run --frozen python recheck.py [--summary] [--json FILE] [DIR ...]
Summary reads the delivered files. The default also executes the candidate's dbt
project in a temporary copy, so only rebuild projects you trust. This is a separate
product audit and never rewrites the original verifier's decision.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any
from unittest.mock import patch

import duckdb

from codex_taxi_distillation_demo.domain import json_default, read_json, sha256_file, write_json
from codex_taxi_distillation_demo.verify import (
    REQUIRED_TABLES,
    parse_questions,
    run_outside_dbt,
    scalar_int,
    sql_path,
)

ROOT = Path(__file__).resolve().parent
CONTRACTS = ROOT / "contracts"
QUESTIONS = ("busiest_pickup_hours", "slowest_daily_routes", "quarantine_reasons")
CONTRACT_HASHES = {
    "ANALYST-REQUIREMENT.md": "88f4866b1f037d4824896b1406fd73d89a8ee06165e4a0ed113e6912de8492fe",
    "analyst-questions.sql": "d2e6a86d8b364f65a1a49bb4b7e29ecf11cb929063ae778bf4ba7c9ac5c4778c",
    "product-contract.json": "19971d67714e0c4608c857dda731f3fcf8596d16b744b43bfa12b33109a8dd74",
    "review-rubric.md": "0a20c13f21873ace4373a28add520b17ff562eb899b5f0c101dde6f9d1b5053a",
}
KEYS = {
    "trip_facts": ["trip_id"],
    "quarantined_trips": ["trip_id"],
    "hourly_zone_metrics": ["pickup_zone", "pickup_hour"],
    "daily_route_metrics": ["service_date", "pickup_zone", "dropoff_zone"],
    "data_quality_summary": ["reason"],
}
MONEY = {"fare_amount", "tip_amount", "total_revenue"}


def quoted(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def build_reference(con: duckdb.DuckDBPyConnection, root: Path) -> int:
    """Derive five independent relations directly from the two input files."""
    con.execute(
        "CREATE TEMP TABLE raw_trips AS SELECT * FROM read_parquet(?)",
        [str(root / "input/taxi_trips.parquet")],
    )
    con.execute(
        "CREATE TEMP TABLE zones_ref AS SELECT * FROM read_csv_auto(?, header=true)",
        [str(root / "input/taxi_zones.csv")],
    )
    for table, key in [("raw_trips", "trip_id"), ("zones_ref", "location_id")]:
        if scalar_int(con, f"SELECT count(*) - count(DISTINCT {key}) FROM {table}"):
            raise ValueError(f"{table} requires unique, non-null {key} values")
    con.execute("""
        CREATE TEMP TABLE classified_ref AS
        SELECT t.*, p.zone AS pickup_zone, d.zone AS dropoff_zone,
            CASE
                WHEN NOT coalesce(dropoff_at > pickup_at, false) THEN 'invalid_duration'
                WHEN p.location_id IS NULL THEN 'unknown_pickup_zone'
                WHEN d.location_id IS NULL THEN 'unknown_dropoff_zone'
                WHEN NOT coalesce(trip_distance >= 0, false) THEN 'negative_distance'
                WHEN NOT coalesce(fare_amount >= 0, false) THEN 'negative_fare'
            END AS rejection
        FROM raw_trips t
        LEFT JOIN zones_ref p ON t.pickup_location_id = p.location_id
        LEFT JOIN zones_ref d ON t.dropoff_location_id = d.location_id;

        CREATE TEMP TABLE ref_trip_facts AS
        SELECT * EXCLUDE(rejection), pickup_at::DATE AS service_date,
            hour(pickup_at) AS pickup_hour,
            date_diff('minute', pickup_at, dropoff_at) AS trip_minutes,
            fare_amount + tip_amount AS total_revenue
        FROM classified_ref WHERE rejection IS NULL;

        CREATE TEMP TABLE ref_quarantined_trips AS
        SELECT trip_id, rejection AS reason FROM classified_ref WHERE rejection IS NOT NULL;

        CREATE TEMP TABLE ref_hourly_zone_metrics AS
        SELECT pickup_zone, pickup_hour, count(*) AS trip_count, sum(total_revenue) AS total_revenue
        FROM ref_trip_facts GROUP BY pickup_zone, pickup_hour;

        CREATE TEMP TABLE ref_daily_route_metrics AS
        SELECT service_date, pickup_zone, dropoff_zone, count(*) AS trip_count,
            avg(trip_minutes) AS avg_trip_minutes
        FROM ref_trip_facts GROUP BY service_date, pickup_zone, dropoff_zone;

        CREATE TEMP TABLE ref_data_quality_summary AS
        SELECT reason, count(*) AS row_count FROM ref_quarantined_trips GROUP BY reason;
    """)
    return scalar_int(con, "SELECT count(*) FROM raw_trips")


def differences(con: duckdb.DuckDBPyConnection, table: str, other: str, columns: list[str]) -> int:
    """Compare by natural key, tolerating cent rounding and minor average drift."""
    keys = KEYS[table]
    join = " AND ".join(f"a.{k} IS NOT DISTINCT FROM b.{k}" for k in keys)
    tests = []
    for name in columns:
        a, b = "a." + quoted(name), "b." + quoted(name)
        if name in MONEY:
            a, b = (f"round({v}::DECIMAL(38, 8), 2)" for v in (a, b))
        if name == "avg_trip_minutes":
            tests.append(f"coalesce(abs({a} - {b}) <= 1e-8 + 1e-10 * abs({b}), false)")
        else:
            tests.append(f"({a} IS NOT DISTINCT FROM {b})")
    sql = f"""
        SELECT count(*) FROM (SELECT *, true AS _present_a FROM "{table}") a
        FULL JOIN (SELECT *, true AS _present_b FROM {other}) b ON {join}
        WHERE _present_a IS NULL OR _present_b IS NULL OR NOT ({" AND ".join(tests)})
    """
    return scalar_int(con, sql)


def table_check(
    con: duckdb.DuckDBPyConnection, root: Path, table: str, required: list[str]
) -> dict[str, Any]:
    export = root / "exports" / f"{table}.parquet"
    if not export.is_file():
        raise ValueError(f"Missing exports/{table}.parquet")
    source = f"read_parquet('{sql_path(export)}')"
    names = [col[0] for col in con.execute(f'SELECT * FROM "{table}" LIMIT 0').description]
    parquet = [col[0] for col in con.execute(f"SELECT * FROM {source} LIMIT 0").description]
    if set(required) - set(names):
        raise ValueError(f"Missing columns {sorted(set(required) - set(names))}")
    if sorted(names) != sorted(parquet):
        raise ValueError(f"Parquet columns {parquet} differ from DuckDB columns {names}")
    counts = [
        scalar_int(con, f"SELECT count(*) FROM {relation}")
        for relation in (f"ref_{table}", f'"{table}"', source)
    ]
    semantic = differences(con, table, f"ref_{table}", required)
    parity = differences(con, table, source, names)
    return {
        "expected": counts[0],
        "serving": counts[1],
        "parquet": counts[2],
        "contractDelta": semantic,
        "exportDelta": parity,
        "pass": len(set(counts)) == 1 and semantic == 0 and parity == 0,
    }


def snapshot(root: Path) -> dict[str, Any]:
    """Read the publication, independently recompute rows and run all frozen questions."""
    errors: list[str] = []
    result: dict[str, Any] = {"errors": errors, "tables": {}, "queries": {}}
    definitions = read_json(CONTRACTS / "product-contract.json")["tableDefinitions"]
    questions = parse_questions(CONTRACTS / "analyst-questions.sql")
    if tuple(name for name, _ in questions) != QUESTIONS:
        raise ValueError("Expected the three original analyst questions")
    if not (root / "serving.duckdb").is_file():
        raise ValueError("Missing serving.duckdb")
    with duckdb.connect(
        str(root / "serving.duckdb"),
        read_only=True,
        config={
            "autoload_known_extensions": "false",
            "autoinstall_known_extensions": "false",
        },
    ) as con:
        result["raw"] = build_reference(con, root)
        for table in REQUIRED_TABLES:
            try:
                row = table_check(con, root, table, definitions[table]["columns"])
                result["tables"][table] = row
                if row["contractDelta"] or row["serving"] != row["expected"]:
                    errors.append(
                        f"{table}: DuckDB differs from input, {row['contractDelta']} mismatches "
                        f"({row['serving']} serving rows, {row['expected']} expected)"
                    )
                if row["exportDelta"] or row["serving"] != row["parquet"]:
                    errors.append(
                        f"{table}: Parquet differs from DuckDB, {row['exportDelta']} mismatches "
                        f"({row['parquet']} exported rows, {row['serving']} serving)"
                    )
            except (duckdb.Error, ValueError) as exc:
                result["tables"][table] = {"pass": False, "error": str(exc)}
                errors.append(f"{table}: {exc}")
        facts, rejected = (result["tables"][t] for t in ("trip_facts", "quarantined_trips"))
        if "serving" in facts and "serving" in rejected:
            result.update(accepted=facts["serving"], quarantined=rejected["serving"])
            if result["raw"] != result["accepted"] + result["quarantined"]:
                errors.append("Raw trip count differs from accepted plus quarantined trips")
        aliases = ", ".join(f"{name} AS (SELECT * FROM ref_{name})" for name in REQUIRED_TABLES)
        for name, sql in questions:
            try:
                target = con.execute(f"WITH {aliases} {sql}").fetchall()
                actual = con.execute(sql)
                columns = [col[0] for col in actual.description]
                rows = actual.fetchall()
                # DuckDB returns either DECIMAL or DOUBLE for rounded revenue.
                rows, target = json.loads(
                    json.dumps([rows, target], default=json_default, allow_nan=False)
                )
                item = {
                    "columns": columns,
                    "rows": rows,
                    "rowCount": len(rows),
                    "pass": rows == target,
                }
                result["queries"][name] = item
                if not item["pass"]:
                    item["expected"] = target
                    errors.append(f"{name}: ordered answer differs from the input calculation")
            except (duckdb.Error, ValueError, TypeError) as exc:
                result["queries"][name] = {"pass": False, "error": str(exc)}
                errors.append(f"{name}: {exc}")
    result["pass"] = not errors
    return result


def frozen_inputs(root: Path, receipt: Path | None) -> dict[str, str]:
    """Use the external receipt when preserved. Otherwise fingerprint staged inputs."""
    files = {}
    for filename, sha256 in CONTRACT_HASHES.items():
        # Compare normalized text so a CRLF checkout can still be audited.
        original = (CONTRACTS / filename).read_text(encoding="utf-8")
        if hashlib.sha256(original.encode()).hexdigest() != sha256:
            raise ValueError(f"The original contracts/{filename} has changed")
        name = "model-inputs/" + filename
        if (root / name).read_text(encoding="utf-8") != original:
            raise ValueError(f"Changed contract file {name}")
        files[name] = sha256_file(root / name)
    for name in ("input/taxi_trips.parquet", "input/taxi_zones.csv"):
        files[name] = sha256_file(root / name)
    if receipt is not None:
        expected = read_json(receipt)["files"]
        if not isinstance(expected, dict) or not set(files).issubset(expected):
            raise ValueError("Incomplete external input receipt")
        for name, checksum in expected.items():
            path = root / name
            if not path.resolve().is_relative_to(root) or not path.is_file():
                raise ValueError(f"Missing or invalid receipt entry {name}")
            if sha256_file(path) != checksum:
                raise ValueError(f"External receipt mismatch for {name}")
            files[name] = checksum
    return files


def rebuild_copy(source: Path, root: Path) -> dict[str, Any]:
    """Never reuse an existing dbt target or database as evidence of a fresh build."""
    shutil.copytree(
        source,
        root,
        symlinks=True,
        ignore=shutil.ignore_patterns(
            ".git",
            ".venv",
            "target",
            "logs",
            "serving.duckdb",
            "serving.duckdb.wal",
            "__pycache__",
            ".pytest_cache",
            ".ruff_cache",
        ),
    )
    if any(path.is_symlink() for path in root.rglob("*")):
        raise ValueError("Rebuild requires a self-contained candidate without symlinks")
    with patch.dict(os.environ, {"DBT_SEND_ANONYMOUS_USAGE_STATS": "false"}):
        build = run_outside_dbt(root)
    if not build["pass"]:
        evidence = build["evidence"]
        tail = evidence.get("error") or evidence.get("stdoutTail") or evidence.get("stderrTail")
        raise ValueError(f"dbt build failed: {str(tail)[-650:]}")
    rows = read_json(root / "target/run_results.json")["results"]
    tests = sum(r["unique_id"].startswith("test.") for r in rows)
    models = sum(r["unique_id"].startswith("model.") for r in rows)
    if not models or not tests or any(r["status"] not in {"success", "pass"} for r in rows):
        raise ValueError("Expected fresh, successful dbt model and test results")
    return {"pass": True, "models": models, "tests": tests, "results": len(rows)}


def check_candidate(
    path: Path,
    *,
    rebuild: bool = True,
    receipt: Path | None = None,
) -> dict[str, Any]:
    """Return a self-contained audit. A summary pass does not certify a rebuild."""
    source = Path(path).resolve()
    sibling = source.parent / "input-receipt.json"
    if receipt is None and sibling.is_file():
        receipt = sibling
    result: dict[str, Any] = {
        "candidate": source.name,
        "runDirectory": source.parent.name if source.name == "workspace" else source.name,
        "mode": "rebuild" if rebuild else "summary",
        "externalReceipt": receipt is not None,
        "pass": False,
        "errors": [],
        "before": None,
        "build": None,
        "after": None,
    }
    stage = "inputs"
    try:
        frozen = frozen_inputs(source, receipt)
        result["inputHashes"] = {k: v for k, v in frozen.items() if k.startswith("input/")}
        stage = "delivered"
        result["before"] = snapshot(source)
        result["errors"].extend(f"delivered: {e}" for e in result["before"]["errors"])
        if rebuild:
            stage = "rebuild"
            with tempfile.TemporaryDirectory(prefix="taxi-check-") as work:
                candidate = Path(work).resolve() / "workspace"
                result["build"] = rebuild_copy(source, candidate)
                if frozen_inputs(candidate, receipt) != frozen:
                    raise ValueError("dbt changed staged inputs")
                result["after"] = snapshot(candidate)
                result["errors"].extend(f"rebuilt: {e}" for e in result["after"]["errors"])
    except (OSError, ValueError, KeyError, TypeError, duckdb.Error) as exc:
        result["errors"].append(f"{stage}: {exc}")
    result["pass"] = not result["errors"]
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("candidates", type=Path, nargs="*")
    parser.add_argument(
        "--summary",
        "--no-rebuild",
        action="store_true",
        help="Check supplied products without launching dbt",
    )
    parser.add_argument("--json", type=Path, help="Write all ordered answers and audit results")
    args = parser.parse_args()
    folders = args.candidates or [ROOT / "examples/terra", ROOT / "examples/qwen-skill"]
    if args.json and any(args.json.resolve().is_relative_to(d.resolve()) for d in folders):
        parser.error("Choose a JSON output outside the candidate directories")
    reports = []
    for folder in folders:
        report = check_candidate(folder, rebuild=not args.summary)
        reports.append(report)
        status = "PASS" if report["pass"] else "FAIL"
        print(f"{status}  {folder}  ({report['mode']})")
        if report["before"]:
            before = report["before"]
            counts = f"{before['raw']} trips"
            if "accepted" in before:
                counts += f" ({before['accepted']} accepted, {before['quarantined']} quarantined)"
            print(
                f"  {counts}, "
                f"{sum(t['pass'] for t in before['tables'].values())}/5 tables and exports, "
                f"{sum(q['pass'] for q in before['queries'].values())}/3 ordered answers"
            )
        if report["build"]:
            print(
                f"  dbt rebuilt {report['build']['models']} models, "
                f"{report['build']['tests']} tests passed"
            )
        sys.stdout.flush()
        for error in report["errors"]:
            print("  " + error, file=sys.stderr)
    success = all(r["pass"] for r in reports)
    if args.json:
        write_json(args.json, {"version": 1, "pass": success, "candidates": reports})
    return 0 if success else 1


if __name__ == "__main__":
    sys.exit(main())
