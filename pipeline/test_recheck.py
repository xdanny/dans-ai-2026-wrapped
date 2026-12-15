"""Contract and failure tests for the supplemental Taxi product checker.

Run from pipeline/ with uv run --frozen python -m pytest -q test_recheck.py.
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import duckdb
import pytest

import recheck

TERRA = recheck.ROOT / "examples/terra"
QWEN = recheck.ROOT / "examples/qwen-skill"


@pytest.fixture
def candidate(tmp_path):
    return shutil.copytree(TERRA, tmp_path / "workspace")


def export(con, path, sql):
    con.execute(f"COPY ({sql}) TO ? (FORMAT PARQUET)", [str(path)])


def variant(root: Path, rejected: bool):
    """Supply hand-calculated tables for two valid trips and optional overlapping errors."""
    shutil.copytree(recheck.CONTRACTS, root / "model-inputs")
    (root / "input").mkdir()
    (root / "exports").mkdir()
    (root / "input/taxi_zones.csv").write_text(
        "location_id,zone\n801,Port\n902,Grove\n1101,Lookout\n", encoding="utf-8"
    )
    with duckdb.connect(str(root / "serving.duckdb")) as con:
        con.execute("""
            CREATE TEMP TABLE trips (
                trip_id BIGINT, pickup_at TIMESTAMP, dropoff_at TIMESTAMP,
                pickup_location_id INTEGER, dropoff_location_id INTEGER,
                trip_distance DOUBLE, fare_amount DOUBLE, tip_amount DOUBLE, passenger_count INT
            );
            INSERT INTO trips VALUES
                (42,'2026-02-14 08:02:50','2026-02-14 08:12:04',801,902,1.3,12,1.5,1),
                (98,'2026-02-14 08:20:00','2026-02-14 08:35:12',801,902,0,0,2.1,2);
            CREATE TABLE trip_facts AS
            SELECT *, 'Port' pickup_zone, 'Grove' dropoff_zone, DATE '2026-02-14' service_date,
                8 pickup_hour, IF(trip_id = 42, 10, 15) trip_minutes,
                IF(trip_id = 42, 13.50, 2.10) total_revenue
            FROM trips;
            CREATE TABLE hourly_zone_metrics AS SELECT 'Port' pickup_zone, 8 pickup_hour,
                2 trip_count, 15.60 total_revenue;
            CREATE TABLE daily_route_metrics AS SELECT DATE '2026-02-14' service_date,
                'Port' pickup_zone, 'Grove' dropoff_zone, 2 trip_count, 12.5 avg_trip_minutes;
            CREATE TABLE quarantined_trips (trip_id BIGINT, reason VARCHAR);
            CREATE TABLE data_quality_summary (reason VARCHAR, row_count BIGINT);
        """)
        if rejected:
            con.execute("""
                INSERT INTO trips VALUES
                    (9,'2026-02-14','2026-02-14',1,2,-1,-1,0,1),
                    (14,'2026-02-14','2026-02-13',1,2,-1,-1,0,1),
                    (73,'2026-02-14','2026-02-15',1,2,-1,-1,0,1),
                    (65,'2026-02-14','2026-02-15',801,2,-1,-1,0,1),
                    (16,'2026-02-14','2026-02-15',801,1101,-1,-1,0,1),
                    (31,'2026-02-14','2026-02-15',1101,902,1,-1,0,1);
                INSERT INTO quarantined_trips VALUES
                    (9,'invalid_duration'), (14,'invalid_duration'), (73,'unknown_pickup_zone'),
                    (65,'unknown_dropoff_zone'), (16,'negative_distance'), (31,'negative_fare');
                INSERT INTO data_quality_summary VALUES
                    ('invalid_duration',2), ('unknown_pickup_zone',1), ('unknown_dropoff_zone',1),
                    ('negative_distance',1), ('negative_fare',1);
            """)
        export(con, root / "input/taxi_trips.parquet", "SELECT * FROM trips")
        for table in recheck.REQUIRED_TABLES:
            export(con, root / f"exports/{table}.parquet", f"SELECT * FROM {table}")
    return root


@pytest.mark.parametrize(("source", "models", "tests"), [(TERRA, 6, 27), (QWEN, 8, 42)])
def test_archived_projects_rebuild_without_modifying_delivery(source, models, tests, tmp_path):
    delivery = shutil.copytree(source, tmp_path / "workspace")
    (delivery / "target").mkdir(exist_ok=True)
    (delivery / "target/run_results.json").write_text("stale", encoding="utf-8")

    def hashes():
        return {p: recheck.sha256_file(p) for p in delivery.rglob("*") if p.is_file()}

    initial = hashes()
    result = recheck.check_candidate(delivery)
    assert result["pass"], result["errors"]
    assert hashes() == initial
    assert result["build"]["models"] == models
    assert result["build"]["tests"] == tests
    assert result["before"] == result["after"]
    before = result["before"]
    assert before["raw"] == 1000
    assert before["tables"]["trip_facts"]["serving"] == 995
    assert before["tables"]["quarantined_trips"]["parquet"] == 5
    queries = before["queries"]
    assert [len(queries[name]["rows"]) for name in recheck.QUESTIONS] == [10, 10, 4]
    assert queries["busiest_pickup_hours"]["rows"][0] == ["Midtown Center", 9, 9, 435.45]
    assert queries["slowest_daily_routes"]["rows"][0] == [
        "2025-01-11",
        "East Village",
        "Midtown Center",
        14,
        31.71,
    ]
    assert queries["quarantine_reasons"]["rows"][0] == ["invalid_duration", 2]


@pytest.mark.parametrize("rejected", [True, False])
def test_changed_zones_and_durations_with_or_without_rejections(tmp_path, rejected):
    root = variant(tmp_path / "candidate's copy", rejected)
    result = recheck.check_candidate(root, rebuild=False)
    assert result["pass"], result["errors"]
    assert result["build"] is None and result["after"] is None
    assert result["before"]["raw"] == (8 if rejected else 2)
    answers = result["before"]["queries"]
    assert answers["busiest_pickup_hours"]["rows"] == [["Port", 8, 2, 15.6]]
    assert answers["slowest_daily_routes"]["rows"] == [["2026-02-14", "Port", "Grove", 2, 12.5]]
    reasons = [
        ["invalid_duration", 2],
        ["negative_distance", 1],
        ["negative_fare", 1],
        ["unknown_dropoff_zone", 1],
        ["unknown_pickup_zone", 1],
    ]
    assert answers["quarantine_reasons"]["rows"] == (reasons if rejected else [])


def test_reordered_columns_rounding_and_small_average_drift(tmp_path):
    root = variant(tmp_path / "changed", True)
    with duckdb.connect(str(root / "serving.duckdb")) as con:
        export(
            con,
            root / "exports/hourly_zone_metrics.parquet",
            "SELECT total_revenue::DOUBLE + 1e-8 AS total_revenue, pickup_hour, "
            "trip_count, pickup_zone FROM hourly_zone_metrics",
        )
        export(
            con,
            root / "exports/daily_route_metrics.parquet",
            "SELECT * REPLACE(avg_trip_minutes + 1e-10 AS avg_trip_minutes) "
            "FROM daily_route_metrics",
        )
    result = recheck.check_candidate(root, rebuild=False)
    assert result["pass"], result["errors"]


@pytest.mark.parametrize(
    ("table", "select"),
    [
        ("hourly_zone_metrics", "* REPLACE (total_revenue + 0.01 AS total_revenue)"),
        ("daily_route_metrics", "* REPLACE (avg_trip_minutes + 0.001 AS avg_trip_minutes)"),
        ("trip_facts", "* REPLACE (42 AS trip_id)"),
        ("quarantined_trips", "* REPLACE ('invalid_duration' AS reason)"),
        ("data_quality_summary", "* REPLACE (row_count + 1 AS row_count)"),
    ],
)
def test_export_with_right_count_and_wrong_values_fails(tmp_path, table, select):
    root = variant(tmp_path / "changed", True)
    with duckdb.connect(str(root / "serving.duckdb")) as con:
        export(con, root / f"exports/{table}.parquet", f"SELECT {select} FROM {table}")
    result = recheck.check_candidate(root, rebuild=False)
    assert not result["pass"]
    record = result["before"]["tables"][table]
    assert record["exportDelta"] and not record["contractDelta"]
    assert record["parquet"] == record["serving"]


@pytest.mark.parametrize(
    ("table", "change", "question", "expected", "actual"),
    [
        ("hourly_zone_metrics", "total_revenue = 16.60", "busiest_pickup_hours", 15.6, 16.6),
        ("daily_route_metrics", "avg_trip_minutes = 13.5", "slowest_daily_routes", 12.5, 13.5),
        ("data_quality_summary", "row_count = 3 WHERE row_count = 2", "quarantine_reasons", 2, 3),
    ],
)
def test_matching_bad_exports_do_not_mask_wrong_answer(
    tmp_path, table, change, question, expected, actual
):
    root = variant(tmp_path / "changed", True)
    with duckdb.connect(str(root / "serving.duckdb")) as con:
        con.execute(f"UPDATE {table} SET {change}")
        export(con, root / f"exports/{table}.parquet", f"SELECT * FROM {table}")
    result = recheck.check_candidate(root, rebuild=False)
    assert not result["pass"]
    comparison = result["before"]["tables"][table]
    assert not comparison["exportDelta"] and comparison["contractDelta"] == 1
    query = result["before"]["queries"][question]
    assert query["expected"][0][-1] == expected
    assert query["rows"][0][-1] == actual


def test_fresh_success_cannot_erase_bad_delivery(candidate):
    with duckdb.connect(str(candidate / "serving.duckdb")) as con:
        con.execute("DELETE FROM trip_facts WHERE trip_id = (SELECT min(trip_id) FROM trip_facts)")
    result = recheck.check_candidate(candidate)
    assert not result["pass"] and not result["before"]["pass"]
    assert result["build"]["pass"] and result["after"]["pass"]
    assert "delivered: trip_facts" in result["errors"][0]


def test_rebuilt_export_corruption_detected_separately(candidate, monkeypatch):
    original = recheck.run_outside_dbt

    def corrupt_rebuild(root):
        assert not (root / "target").exists()
        assert not (root / "serving.duckdb").exists()
        build = original(root)
        (root / "exports/trip_facts.parquet").unlink()
        return build

    monkeypatch.setattr(recheck, "run_outside_dbt", corrupt_rebuild)
    result = recheck.check_candidate(candidate)
    assert not result["pass"] and result["before"]["pass"]
    assert result["build"]["pass"] and not result["after"]["pass"]
    assert "rebuilt: trip_facts: Missing exports/trip_facts.parquet" in result["errors"]
    assert (candidate / "exports/trip_facts.parquet").is_file()


def test_original_analyst_questions_and_external_receipt_protected(candidate, tmp_path):
    files = recheck.frozen_inputs(candidate, None)
    receipt = tmp_path / "input-receipt.json"
    recheck.write_json(receipt, {"files": files})
    result = recheck.check_candidate(candidate, rebuild=False)
    assert result["pass"] and result["externalReceipt"]
    zones = candidate / "input/taxi_zones.csv"
    zones.write_bytes(zones.read_bytes() + b"\n")
    result = recheck.check_candidate(candidate, rebuild=False)
    assert "inputs: External receipt mismatch for input/taxi_zones.csv" in result["errors"]
    receipt.unlink()
    (candidate / "model-inputs/analyst-questions.sql").write_text("SELECT 1;", encoding="utf-8")
    result = recheck.check_candidate(candidate, rebuild=False)
    assert "inputs: Changed contract file model-inputs/analyst-questions.sql" in result["errors"]


def test_duplicate_trip_ids_fail(tmp_path):
    root = variant(tmp_path / "changed", False)
    path = root / "input/taxi_trips.parquet"
    with duckdb.connect() as con:
        con.execute("CREATE TABLE staging AS SELECT * FROM read_parquet(?)", [str(path)])
        export(con, path, "SELECT * REPLACE (42 AS trip_id) FROM staging")
    result = recheck.check_candidate(root, rebuild=False)
    assert not result["pass"]
    assert "unique, non-null trip_id" in result["errors"][0]


def test_build_without_tests_cannot_inherit_stale_test_results(candidate, monkeypatch):
    recheck.write_json(
        candidate / "target/run_results.json",
        {
            "results": [
                {"unique_id": "test.historical", "status": "pass"},
                {"unique_id": "model.historical", "status": "success"},
            ]
        },
    )

    def no_tests(root):
        assert not (root / "target").exists()
        recheck.write_json(
            root / "target/run_results.json",
            {"results": [{"unique_id": "model.new", "status": "success"}]},
        )
        return {"pass": True}

    monkeypatch.setattr(recheck, "run_outside_dbt", no_tests)
    result = recheck.check_candidate(candidate)
    assert result["before"]["pass"] and not result["pass"]
    assert "Expected fresh, successful dbt model and test results" in result["errors"][0]


def test_rebuild_detects_staged_input_change(candidate, monkeypatch):
    def change_data(source, root):
        shutil.copytree(source, root)
        (root / "input/taxi_zones.csv").write_text("location_id,zone\n", encoding="utf-8")
        return {"pass": True}

    monkeypatch.setattr(recheck, "rebuild_copy", change_data)
    result = recheck.check_candidate(candidate)
    assert result["before"]["pass"] and not result["pass"]
    assert "dbt changed staged inputs" in result["errors"][0]


def test_cli_summary_continues_after_failure_and_writes_all_answers(
    candidate, tmp_path, monkeypatch
):
    report = tmp_path / "reports" / "report.json"
    (candidate / "exports/trip_facts.parquet").unlink()
    monkeypatch.setattr(recheck, "run_outside_dbt", lambda root: pytest.fail("dbt was invoked"))
    monkeypatch.setattr(
        sys, "argv", ["recheck.py", "--summary", "--json", str(report), str(candidate), str(QWEN)]
    )
    assert recheck.main() == 1
    audit = json.loads(report.read_text(encoding="utf-8"))
    assert not audit["pass"]
    damaged, good = audit["candidates"]
    assert "Missing exports/trip_facts.parquet" in damaged["errors"][0]
    assert good["pass"] and good["mode"] == "summary" and good["build"] is None
    assert len(good["before"]["queries"]["slowest_daily_routes"]["rows"]) == 10
