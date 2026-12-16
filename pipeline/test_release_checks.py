"""Check the evidence boundary on local temporary files, without running a model."""

from __future__ import annotations

import json

import duckdb
import pytest

if __package__:
    from . import release_checks as rc
    from .test_analyze import receipt
else:
    import release_checks as rc
    from test_analyze import receipt


def synthetic_package(base):
    """Use one real assignment identity with empty, explicitly artificial observations."""
    run = receipt("1-green-2025-02-standard")
    a = run["attempts"][0]
    a["commands"] = 0
    original = {key: val for key, val in a.items() if key != "commands"}
    original_run = dict(run, attempts=[original])
    record = {
        "number": 1,
        "files": {},
        "events": [],
        "hashes": {
            "attempt-1." + name: "a" * 64
            for name in ("audit.json", "events.jsonl", "verification.json")
        },
        "checks": [{"name": "fixture check", "pass": True}],
        "build": None,
        "submitted": None,
        "rebuilt": None,
        "auditProblems": [],
    }
    record["hashes"]["attempt-1.result.json"] = rc.rebuild.receipt_hash(original)
    trace = {
        "id": run["run_id"],
        "sourceSha256": rc.rebuild.receipt_hash(original_run),
        "attempts": [record],
    }
    frozen = {"schema": 1, "scheduleSha256": run["scheduleSha256"]}
    rc.evidence.dump(base / "runs.json", {**frozen, "runs": [run]})
    rc.evidence.dump(base / "index.json", {**frozen, "complete": False, "planned": 144})
    path = base / "traces" / (trace["id"] + ".json")
    rc.evidence.dump(path, trace)
    seal(base)
    return path


def seal(root):
    rc.evidence.dump(
        root / "integrity.json",
        {
            p.relative_to(root).as_posix(): rc.evidence.digest(p)
            for p in root.rglob("*")
            if p.is_file() and p.name != "integrity.json"
        },
    )


def test_dbt_local_module_imports_are_not_hostnames():
    commands = [
        "from dbt.adapters.duckdb.environments.local import LocalEnvironment",
        "from dbt.adapters.duckdb.local import LocalEnvironment",
        "import dbt.adapters.duckdb.environments.local as local",
        "import dbt.adapters.duckdb.local as local",
        "ModuleNotFoundError: No module named 'dbt.adapters.duckdb.local'",
    ]
    rc.check_identities(json.dumps(commands), "fixture")
    for bad in [
        "https://dbt.adapters.duckdb.environments.local/",
        "ping dbt.adapters.duckdb.local",
        "import other.duckdb.local as local",
        "import dbt.adapters.duckdb.local as local # ping host.local",
    ]:
        with pytest.raises(ValueError, match="identity-like"):
            rc.check_identities(json.dumps(commands + [bad]), "fixture")


def test_whole_inventory_and_completion_guard(tmp_path):
    synthetic_package(tmp_path)
    assert rc.verify(tmp_path, allow_partial=True) == dict(
        commands=0, attempts=1, exports=0, uniqueObjects=0
    )
    with pytest.raises(ValueError, match="Incomplete cohort"):
        rc.verify(tmp_path)
    (tmp_path / "old.txt").write_text("stale")
    with pytest.raises(ValueError, match="inventory"):
        rc.verify(tmp_path, allow_partial=True)
    seal(tmp_path)
    with pytest.raises(ValueError):
        rc.verify(tmp_path, allow_partial=True)


@pytest.mark.parametrize(
    "kind",
    [
        "changed",
        "link",
        "field",
        "outcome",
        "private host",
        "path",
        "invalid review",
        "duplicate key",
        "missing command",
    ],
)
def test_rejects_mutated_evidence_even_with_updated_digests(tmp_path, kind):
    path = synthetic_package(tmp_path)
    trace = rc.evidence.load(path)
    a = trace["attempts"][0]
    if kind == "changed":
        path.write_text("{}")
    elif kind == "link":
        (tmp_path / "extra.json").symlink_to(path)
    elif kind == "duplicate key":
        path.write_text('{"id":"stale",' + path.read_text()[1:])
        seal(tmp_path)
    else:
        if kind == "field":
            a["privateState"] = "extra"
        if kind == "outcome":
            a["checks"][0]["pass"] = False
        if kind == "private host":
            a["auditProblems"] = ["fixture" + "." + "lan"]
        if kind == "path":
            a["files"]["../old.sql"] = "select 1"
        if kind == "invalid review":
            trace["review"] = {}
        if kind == "missing command":
            a["events"] = [{"command": "echo unrelated"}]
        path.write_text(json.dumps(trace))
        seal(tmp_path)
    with pytest.raises(ValueError):
        rc.verify(tmp_path, allow_partial=True)


def test_parquet_only_allows_named_contract_data_and_plain_metadata(tmp_path):
    with duckdb.connect(config={"threads": 1}) as con:
        for i, (query, opts, expected) in enumerate(
            (
                ("select 'negative_fare' reason, 1 row_count", "", None),
                ("select 'other_private_text' reason, 2 row_count", "", "nonpublic text"),
                ("select 'negative_fare' reason, 'private' row_count", "", "unexpected data type"),
                (
                    "select 'negative_fare' reason, 2 row_count, 'extra' note",
                    "",
                    "different columns",
                ),
                (
                    "select 'negative_fare' reason, 2 row_count",
                    ",KV_METADATA {note:'extra'}",
                    "metadata",
                ),
            )
        ):
            file = tmp_path / f"export{i}.parquet"
            con.execute(f"COPY ({query}) TO ? (FORMAT PARQUET{opts})", [str(file)])
            if expected:
                with pytest.raises(ValueError, match=expected):
                    rc.screen_parquet(con, file, "data_quality_summary", set())
            else:
                assert rc.screen_parquet(con, file, "data_quality_summary", set()) == 2


def test_wrong_zone_representation_still_requires_a_known_public_location(tmp_path):
    with duckdb.connect(config={"threads": 1}) as con:
        for i, (zone, reason) in enumerate(
            (
                ("1::BIGINT", None),
                ("266::BIGINT", "nonpublic"),
                ("2::INTEGER", "nonpublic"),
                ("1::DOUBLE", "unexpected text format"),
                ("'1'::VARCHAR", "nonpublic"),
            )
        ):
            path = tmp_path / f"route{i}.parquet"
            con.execute(
                f"COPY (SELECT {zone} pickup_zone, 3 pickup_hour, 10 trip_count, "
                "50 total_revenue) TO ? (FORMAT PARQUET)",
                [str(path)],
            )
            args = con, path, "hourly_zone_metrics", {"Newark Airport"}, {1}
            if reason:
                with pytest.raises(ValueError, match=reason):
                    rc.screen_parquet(*args)
            else:
                assert rc.screen_parquet(*args) == 4


def test_query_answers_limited_to_public_strings():
    query = {"columns": ["pickup_zone"], "rows": [["West Village"]], "rowCount": 1, "pass": True}
    snap = {"raw": 4096, "pass": True, "tables": {}, "queries": {"busiest_pickup_hours": query}}
    rc.check_snapshot(snap, {"West Village"})
    with pytest.raises(ValueError, match="Nonpublic"):
        rc.check_snapshot(snap, set())


def test_unlisted_command_fields_rejected():
    with pytest.raises(ValueError, match="fields"):
        rc.projected({"number": 1, "events": [{"command": "x", "extra": "unrelated"}]})
