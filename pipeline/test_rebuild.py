"""Small offline fixtures for the released export checker. No real student code runs."""

from __future__ import annotations

import json
import shutil

import duckdb
import pytest

if __package__:
    from . import rebuild as cli
else:
    import rebuild as cli


RID = "1-green-2025-02-standard"
TRACE = f"traces/{RID}.json"
FAKE = "0" * 64
SOURCE = {
    "dbt_project.yml": """
name: sample
profile: sample
version: '1.0.0'
config-version: 2
models:
  sample:
    +materialized: table
""",
    "profiles.yml": """
sample:
  target: dev
  outputs:
    dev: {type: duckdb, path: serving.duckdb, schema: main, threads: 1}
""",
    "models/trip_facts.sql": """
select *, 'Port' pickup_zone, 'Grove' dropoff_zone, pickup_at::date service_date,
       hour(pickup_at) pickup_hour, date_diff('minute',pickup_at,dropoff_at) trip_minutes,
       fare_amount + tip_amount total_revenue
from read_parquet('input/taxi_trips.parquet') where pickup_at < dropoff_at
""",
    "models/quarantined_trips.sql": """
select trip_id, 'invalid_duration' as reason from read_parquet('input/taxi_trips.parquet')
where pickup_at >= dropoff_at
""",
    "models/hourly_zone_metrics.sql": """
select pickup_zone, pickup_hour, count(*) trip_count, sum(total_revenue) total_revenue
from {{ ref('trip_facts') }} group by all
""",
    "models/daily_route_metrics.sql": """
select service_date, pickup_zone, dropoff_zone, count(*) trip_count,
       avg(trip_minutes) avg_trip_minutes
from {{ ref('trip_facts') }} group by all
""",
    "models/data_quality_summary.sql": """
select reason, count(*) row_count from {{ ref('quarantined_trips') }} group by reason
""",
    "tests/check_totals.sql": """
select count(*) n from {{ ref('trip_facts') }} having count(*) <> 2
""",
    "scripts/unused.sh": "exit 1\n",
    "dbt_plugins/__init__.py": "",
    "unused.py": "raise AssertionError('Do not execute retained helpers')\n",
}
ANSWERS = {
    "busiest_pickup_hours": (
        ["pickup_zone", "pickup_hour", "trip_count", "total_revenue"],
        ["Port", 8, 2, 15.60],
    ),
    "slowest_daily_routes": (
        ["service_date", "pickup_zone", "dropoff_zone", "trip_count", "avg_trip_minutes"],
        ["2026-02-14", "Port", "Grove", 2, 12.5],
    ),
    "quarantine_reasons": (["reason", "row_count"], ["invalid_duration", 1]),
}


def dump(path, value):
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def seal(root):
    dump(
        root / "integrity.json",
        {
            p.relative_to(root).as_posix(): cli.sha(p.read_bytes())
            for p in root.rglob("*")
            if p.is_file() and p.name != "integrity.json"
        },
    )


def mutate(root, update):
    trace = cli.decode((root / TRACE).read_bytes())
    update(trace["attempts"][0])
    dump(root / TRACE, trace)
    seal(root)


def fixture_data(folder):
    folder.mkdir(parents=True)
    (folder / "taxi_zones.csv").write_text("location_id,zone\n801,Port\n902,Grove\n")
    with duckdb.connect(config={"threads": "1"}) as con:
        con.execute("""
            CREATE TABLE trips(trip_id BIGINT, pickup_at TIMESTAMP, dropoff_at TIMESTAMP,
                pickup_location_id INT, dropoff_location_id INT, trip_distance DOUBLE,
                fare_amount DECIMAL(12,2), tip_amount DECIMAL(12,2), passenger_count INT);
            INSERT INTO trips VALUES
                (42,'2026-02-14 08:02:50','2026-02-14 08:12:04',801,902,1.3,12,1.5,1),
                (98,'2026-02-14 08:20:00','2026-02-14 08:35:12',801,902,0,0,2.1,2),
                (73,'2026-02-14','2026-02-14',801,902,0,0,2.1,2);
        """)
        con.execute("COPY trips TO ? (FORMAT PARQUET)", [str(folder / "taxi_trips.parquet")])


def object_file(root, source):
    data = source.read_bytes()
    digest = cli.sha(data)
    obj = root / "objects" / (digest + ".parquet")
    obj.parent.mkdir(exist_ok=True, parents=True)
    obj.write_bytes(data)
    return digest


@pytest.fixture
def bundle(tmp_path, monkeypatch):
    # Use the registered slot's metadata with synthetic local inputs only.
    root, study = tmp_path / "bundle", tmp_path / "study"
    signature, design = cli.analyze.registered()
    slot = next(s for s in design["slots"] if s["id"] == RID)
    data = study / "heldout" / slot["dataset"]
    local = tmp_path / "fixture"
    fixture_data(local / "input")
    shutil.copytree(local / "input", data)
    manifest = data / "dataset-manifest.json"
    dump(
        manifest,
        {
            "schemaVersion": 1,
            "fixtureRevision": slot["dataset"],
            "files": {p.name: {"sha256": cli.sha(p.read_bytes())} for p in data.iterdir()},
        },
    )
    design["inputs"][f"pipeline/study/heldout/{slot['dataset']}/dataset-manifest.json"] = cli.sha(
        manifest.read_bytes()
    )
    monkeypatch.setattr(cli, "STUDY", study)
    monkeypatch.setattr(cli.analyze, "registered", lambda: (signature, design))
    exports = {}
    with duckdb.connect(config={"threads": "1"}) as con:
        cli.recheck.build_reference(con, local)
        for name, table in cli.EXPORTS.items():
            dest = tmp_path / f"{table}.parquet"
            con.execute(f"COPY ref_{table} TO ? (FORMAT PARQUET)", [str(dest)])
            exports[name] = object_file(root, dest)
    run = {
        "schema_version": 1,
        "run_id": RID,
        "model": design["model"],
        "provider": "splash",
        "scheduleSha256": signature,
        "input_receipt_sha256": FAKE,
        "slot": slot,
        "started_at": "2026-11-02T00:00:00Z",
        "finished_at": "2026-11-02T00:01:00Z",
        "selected_skills": ["dbt-data-product", "duckdb-analysis"],
        "accepted": True,
        "attempts": [],
    }
    details = []
    for i in (1, 2):
        stem = f"attempt-{i}"
        receipt = {
            "attempt": i,
            "accepted": i == 2,
            "independent": i == 2,
            "receiptIntact": True,
            "elapsed_seconds": 30,
            "findings": [] if i == 2 else ["outside build"],
            "budget": design["budgetSeconds"][i - 1],
            "timeout": False,
            "exit_code": 0,
            "events_file": stem + ".events.jsonl",
            "verification_file": stem + ".verification.json",
            "workspace_snapshot": stem + ".workspace",
            "promptSha256": design["prompts"][slot["condition"]][i - 1],
        }
        run["attempts"].append(receipt)
        details.append(
            {
                "number": i,
                "files": SOURCE,
                "events": [],
                "checks": [{"name": "outside build", "pass": i == 2}],
                "hashes": {
                    **exports,
                    "serving.duckdb": FAKE,
                    stem + ".result.json": cli.receipt_hash(receipt),
                    stem + ".events.jsonl": FAKE,
                    stem + ".verification.json": FAKE,
                    stem + ".audit.json": FAKE,
                },
                "submitted": {
                    "queries": {
                        name: {"columns": columns, "rows": [answer], "rowCount": 1}
                        for name, (columns, answer) in ANSWERS.items()
                    }
                },
            }
        )
    dump(root / TRACE, {"id": RID, "sourceSha256": cli.receipt_hash(run), "attempts": details})
    for a in run["attempts"]:
        a["commands"] = 0
    dump(root / "runs.json", {"schema": 1, "scheduleSha256": signature, "runs": [run]})
    dump(
        root / "index.json",
        {"schema": 1, "scheduleSha256": signature, "planned": 144, "complete": False},
    )
    seal(root)
    return root


def test_all_attempts_are_data_only(bundle, monkeypatch, capsys):
    monkeypatch.setattr(cli, "trusted_build", lambda *_: pytest.fail("executed dbt"))
    mutate(bundle, lambda a: a["files"].update({"models/bad.sql": "invalid student SQL"}))
    assert cli.main(["--all", "--root", str(bundle), "--json"]) == 0
    report = json.loads(capsys.readouterr().out)
    assert not report["bundleComplete"] and report["plannedRuns"] == 144
    assert report["recordedRuns"] == 1
    assert [c["historical"]["accepted"] for c in report["checks"]] == [False, True]
    for item in report["checks"]:
        saved = item["savedExports"]
        assert item["pass"] and item["rebuild"] is None
        assert (saved["raw"], saved["accepted"], saved["quarantined"]) == (3, 2, 1)
        assert set(item["recordedAnalyst"].values()) == {"match"}
        assert saved["queries"]["busiest_pickup_hours"]["rows"] == [["Port", 8, 2, 15.6]]


def test_extract_byte_copies_only(bundle, tmp_path):
    b = cli.Bundle(bundle)
    dest = tmp_path / "inspection"
    item = cli.inspect_run(b, RID, attempt=2, destination=dest)
    assert item["pass"] and not (dest / "serving.duckdb").exists()
    for name, text in SOURCE.items():
        assert (dest / name).read_bytes() == text.encode()
        assert (dest / name).stat().st_mode & 0o111 == 0
    for name, digest in b.trace(RID)[1]["hashes"].items():
        if name in cli.EXPORTS:
            assert cli.sha((dest / name).read_bytes()) == digest
    with pytest.raises(ValueError, match="new directory"):
        cli.inspect_run(b, RID, destination=dest)
    with pytest.raises(ValueError, match="outside the study"):
        cli.inspect_run(b, RID, destination=bundle / "new")


def test_extraction_rejects_traversal_and_aliases():
    for invalid in (
        "../escape.py",
        "models/../../bad.sql",
        "/tmp/bad.py",
        "models\\bad.sql",
        "models//bad.sql",
        ".git/hooks/unsafe.sh",
        "input/x.csv",
        "exports/f.sql",
        "model-inputs/x.sql",
        "target/stale.yml",
        "untrusted.exe",
        "C:/bad.sql",
    ):
        with pytest.raises(ValueError, match="path"):
            cli.project_files({invalid: ""})
    for names in (("t.sql", "T.sql"), ("unsafe.sql", "unsafe.sql/child.py")):
        with pytest.raises(ValueError, match="Ambiguous"):
            cli.project_files(dict.fromkeys(names, ""))


def test_symlinks_refused_before_any_extraction(bundle, tmp_path):
    b = cli.Bundle(bundle)
    alias = tmp_path / "alias"
    alias.symlink_to(tmp_path, target_is_directory=True)
    with pytest.raises(ValueError, match="Symlink"):
        cli.inspect_run(b, RID, destination=alias / "new")
    files = bundle / "objects"
    files.rename(tmp_path / "relocated")
    files.symlink_to(tmp_path / "relocated", target_is_directory=True)
    with pytest.raises(ValueError, match="Symlink"):
        cli.inspect_run(b, RID, destination=tmp_path / "new")
    assert not (tmp_path / "new").exists()


def test_attempt_and_slot_validation(bundle):
    b = cli.Bundle(bundle)
    for i in (0, -1, True, 3):
        with pytest.raises(ValueError, match="Attempt"):
            cli.inspect_run(b, RID, attempt=i)
    with pytest.raises(ValueError, match="recorded run ID"):
        cli.inspect_run(b, "../" + RID)
    path = bundle / "runs.json"
    runs = cli.decode(path.read_bytes())
    runs["runs"][0]["slot"]["dataset"] = "../unexpected"
    dump(path, runs)
    seal(bundle)
    with pytest.raises(ValueError, match="slot differs"):
        cli.Bundle(bundle)


@pytest.mark.parametrize("change", ["trace", "object", "input", "digest", "receipt", "foreign"])
def test_tampering_is_not_a_product_failure(bundle, change):
    if change == "trace":
        with (bundle / TRACE).open("ab") as out:
            out.write(b" ")
    elif change == "object":
        next((bundle / "objects").glob("*.parquet")).write_bytes(b"bad")
    elif change == "input":
        (cli.STUDY / "heldout/green-2025-02/taxi_zones.csv").write_text("changed")
    elif change == "digest":
        mutate(bundle, lambda a: a["hashes"].update({"exports/trip_facts.parquet": "../bad"}))
    elif change == "receipt":
        mutate(bundle, lambda a: a["hashes"].update({"attempt-1.result.json": FAKE}))
    elif change == "foreign":
        mutate(bundle, lambda a: a["hashes"].update({"exports/other.parquet": FAKE}))
    with pytest.raises(ValueError):
        cli.inspect_run(cli.Bundle(bundle), RID)


def test_missing_export_keeps_other_checks(bundle):
    mutate(bundle, lambda a: a["hashes"].pop("exports/trip_facts.parquet"))
    item = cli.inspect_run(cli.Bundle(bundle), RID)
    assert not item["pass"]
    assert item["missingExports"] == ["exports/trip_facts.parquet"]
    assert not item["savedExports"]["tables"]["trip_facts"]["pass"]
    assert all(q["pass"] for q in item["savedExports"]["queries"].values())


def test_edited_values_after_rehash_fail_contract_and_ordered_answers(bundle, tmp_path):
    bad = tmp_path / "bad.parquet"
    with duckdb.connect(config={"threads": "1"}) as con:
        con.execute(
            "COPY (SELECT 'Port' pickup_zone, 8 pickup_hour, 2 trip_count, "
            "15.61 total_revenue) TO ? (FORMAT PARQUET)",
            [str(bad)],
        )
    digest = object_file(bundle, bad)
    mutate(bundle, lambda a: a["hashes"].update({"exports/hourly_zone_metrics.parquet": digest}))
    item = cli.inspect_run(cli.Bundle(bundle), RID)
    assert (
        not item["pass"]
        and item["savedExports"]["tables"]["hourly_zone_metrics"]["contractDelta"] == 1
    )
    assert item["recordedAnalyst"]["busiest_pickup_hours"] == "different"


def test_rebuild_requires_exact_opt_in(bundle):
    for arguments in ([RID, "--rebuild"], ["--all", "--rebuild-trusted"]):
        with pytest.raises(SystemExit) as exc:
            cli.main(["--root", str(bundle), *arguments])
        assert exc.value.code == 2


def test_fresh_trusted_dbt_project(bundle):
    report = cli.inspect_run(cli.Bundle(bundle), RID, attempt=2, rebuild_trusted=True)
    assert report["pass"], report["rebuild"]
    assert report["rebuild"]["build"] == {"pass": True, "models": 5, "tests": 1, "results": 6}
    assert set(report["rebuild"]["snapshot"]["tables"]) == set(cli.EXPORTS.values())


def test_fresh_build_cannot_replace_the_original_exports(bundle, monkeypatch):
    def altered(project, fresh):
        assert not any((project / "exports").iterdir())
        assert not (project / "serving.duckdb").exists()
        shutil.copytree(project, fresh)
        with duckdb.connect(str(fresh / "serving.duckdb"), config={"threads": "1"}) as con:
            cli.recheck.build_reference(con, fresh)
            for table in cli.EXPORTS.values():
                con.execute(f"CREATE TABLE {table} AS SELECT * FROM ref_{table}")
            con.execute("UPDATE hourly_zone_metrics SET total_revenue=15.61")
            for path, table in cli.EXPORTS.items():
                con.execute(f"COPY {table} TO ? (FORMAT PARQUET)", [str(fresh / path)])
        return {"pass": True, "models": 5, "tests": 1, "results": 6}

    monkeypatch.setattr(cli.recheck, "rebuild_copy", altered)
    item = cli.inspect_run(cli.Bundle(bundle), RID, attempt=2, rebuild_trusted=True)
    assert item["savedExports"]["pass"] and not item["pass"]
    result = item["rebuild"]["snapshot"]["tables"]["hourly_zone_metrics"]
    assert result["exportDelta"] == result["contractDelta"] == 1


def test_different_recorded_answer_is_separate_from_saved_table_correctness(bundle):
    mutate(bundle, lambda a: a["submitted"]["queries"]["quarantine_reasons"]["rows"].clear())
    item = cli.inspect_run(cli.Bundle(bundle), RID)
    assert item["savedExports"]["pass"] and not item["pass"]
    assert item["recordedAnalyst"]["quarantine_reasons"] == "different"


def test_empty_submission_reports_unavailable_answers(bundle):
    def remove_products(item):
        for key in (*cli.EXPORTS, "serving.duckdb"):
            del item["hashes"][key]
        item["submitted"] = None

    mutate(bundle, remove_products)
    item = cli.inspect_run(cli.Bundle(bundle), RID)
    assert not item["pass"] and len(item["missingExports"]) == 5
    assert set(item["recordedAnalyst"].values()) == {"unavailable"}


def test_cli_separates_incomplete_product_from_missing_evidence(bundle, capsys):
    dump(bundle / "markers.json", {})
    mutate(bundle, lambda a: a["hashes"].pop("exports/quarantined_trips.parquet"))
    assert cli.main(["--root", str(bundle), RID]) == 1
    text = capsys.readouterr().out
    assert "1/144 runs (partial)" in text and "original verifier rejected" in text
    assert "Missing exports · exports/quarantined_trips.parquet" in text
    assert "historical submitted database was not reopened" in text
    digest = cli.Bundle(bundle).trace(RID)[0]["hashes"]["exports/trip_facts.parquet"]
    (bundle / "objects" / (digest + ".parquet")).unlink()
    with pytest.raises(SystemExit) as exc:
        cli.main(["--root", str(bundle), RID])
    assert exc.value.code == 2
    assert "Cannot verify evidence" in capsys.readouterr().err


def test_large_dbt_seed_requires_exact_serialization_of_the_registered_month(tmp_path):
    dataset = "yellow-2025-02"
    canonical = tmp_path / "copy.csv"
    with duckdb.connect(config={"threads": 1}) as con:
        con.read_parquet(str(cli.STUDY / "heldout" / dataset / "taxi_trips.parquet")).order(
            "trip_id"
        ).write_csv(str(canonical), header=True)
    data = canonical.read_bytes()
    name = "seeds/taxi_trips.csv"
    assert 250_000 < len(data) < 500_000
    assert cli.project_files({name: data.decode()}, dataset) == {name: data}
    for path, payload, month in (
        ("payload.sql", data, dataset),
        (name, data, "green-2025-02"),
        (name, data + b"x", dataset),
        (name, data, None),
        (name, data * 2, dataset),
    ):
        with pytest.raises(ValueError):
            cli.check_project_size(path, payload, month)
