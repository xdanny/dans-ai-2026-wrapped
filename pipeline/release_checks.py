"""Verify the exact evidence inventory and screen every saved Parquet object.

A data-only check. No candidate code, arbitrary SQL, model or private logs.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from pathlib import Path

import duckdb

if __package__:
    from . import analyze, evidence, rebuild
else:
    import analyze
    import evidence
    import rebuild

HERE = Path(__file__).parent.resolve()
STUDY = HERE / "study"
CONTRACT = evidence.load(HERE / "contracts/product-contract.json")
DEFS = CONTRACT["tableDefinitions"]
HASH = re.compile("[0-9a-f]{64}")
NUMERIC = re.compile(r"U?(?:BIG|SMALL|TINY|HUGE)?INT(?:EGER)?|DOUBLE|FLOAT|DECIMAL\(\d+,\d+\)")
TEXT = ("reason", "pickup_zone", "dropoff_zone")
MARKS = re.compile(
    r"(?i)(?:\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|"
    r"\b(?:github_pat_|gh[pousr]_|sk-[A-Za-z0-9_-]{24,}|AKIA[A-Z0-9]{12}|"
    r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\b|"
    r"(?:^|[\s\"'/])(?:[^\s/.]+\.)+(?:local|lan|internal)\b|"
    r"\b(?:auth|config)\.json\b|\.ssh/|\.t3/|/Documents/workspace/|"
    r"(?<![A-Z])(?:OPENAI_API_KEY|GITHUB_TOKEN|TAXI_API_KEY|SPLASH_API_KEY))"
)


def need(ok, message):
    if not ok:
        raise ValueError(message)


def checked_file(base, name, expected):
    need(HASH.fullmatch(expected) is not None, "Invalid hash")
    if str(Path(name)) != name or not all(
        evidence.SIMPLE_PATH.fullmatch(p) for p in Path(name).parts
    ):
        raise ValueError("Invalid asset path")
    path = base / name
    need(
        path.resolve().is_relative_to(base.resolve()) and not path.is_symlink(),
        "Symlink or path escaped package",
    )
    need(path.is_file() and evidence.digest(path) == expected, "Modified or missing file " + name)
    return path


def zone_lookup(dataset):
    with (dataset / "taxi_zones.csv").open(newline="", encoding="utf-8") as file:
        return {int(r["location_id"]): r["zone"] for r in csv.DictReader(file)}


def screen_parquet(con, path, table, zones, zone_ids=frozenset()):
    """Allow only public zone strings, contract reasons, numbers and dates."""
    need(table in DEFS, "Unexpected table")
    key = table + " " + path.name[:12]
    need(
        not path.is_symlink() and path.is_file() and path.stat().st_size <= 8_000_000,
        key + " is not a regular small file",
    )
    quoted = str(path.resolve())
    metadata = con.execute(
        "SELECT created_by, encryption_algorithm, footer_signing_key_metadata "
        "FROM parquet_file_metadata(?)",
        [quoted],
    ).fetchall()
    need(
        len(metadata) == 1
        and metadata[0][1:] == (None, None)
        and re.fullmatch(r"DuckDB version v[0-9.]+ \(build [a-fA-F0-9]+\)", metadata[0][0] or ""),
        key + " unexpected writer or security metadata",
    )
    need(
        con.execute("select count(*) from parquet_kv_metadata(?)", [quoted]).fetchone()[0] == 0,
        key + " unexpected file-level metadata",
    )
    schema = con.execute("DESCRIBE SELECT * FROM read_parquet(?)", [quoted]).fetchall()
    columns = [n for n, *_ in schema]
    need(
        len(columns) == len(set(columns)) and set(columns) == set(DEFS[table]["columns"]),
        key + " different columns",
    )
    for col, dtype, *_ in schema:
        if col in TEXT:
            # A rejected submission exported the public location IDs in place of
            # names. Preserve that mistake verbatim. Check every ID against the
            # frozen lookup, without broadening the grade or accepting free text.
            is_id = col != "reason" and dtype in ("INTEGER", "BIGINT", "SMALLINT")
            need(dtype == "VARCHAR" or is_id, key + " unexpected text format")
            # col came from TEXT, never from untrusted SQL.
            rows = con.execute(f'SELECT DISTINCT "{col}" FROM read_parquet(?)', [quoted]).fetchall()
            allowed = (
                set(CONTRACT["quarantineReasonPrecedence"])
                if col == "reason"
                else zone_ids
                if is_id
                else zones
            )
            need(all(v is None or v in allowed for (v,) in rows), key + " nonpublic text")
        elif col in ("pickup_at", "dropoff_at", "service_date"):
            need(
                dtype in ("DATE", "TIMESTAMP", "TIMESTAMP_NS", "TIMESTAMP_MS"),
                key + " unexpected timestamp type",
            )
        else:
            need(NUMERIC.fullmatch(dtype), key + " unexpected data type")
    return len(columns)


def fields(record, spec):
    need(type(record) is dict and set(record) == set(spec.split()), "Unexpected receipt fields")


def check_snapshot(snapshot, zones):
    if snapshot is None:
        return
    need(
        {"raw", "pass", "tables", "queries"}
        <= snapshot.keys()
        <= {"raw", "pass", "tables", "queries", "accepted", "quarantined"}
        and set(snapshot["tables"]) <= DEFS.keys()
        and set(snapshot["queries"]) <= set(rebuild.recheck.QUESTIONS),
        "Unexpected snapshot content",
    )
    for table in snapshot["tables"].values():
        need(
            {"pass"}
            <= table.keys()
            <= {"pass", "serving", "expected", "parquet", "exportDelta", "contractDelta"}
            and all(type(v) in (bool, int) for v in table.values()),
            "Unexpected table results",
        )
    allowed = zones | set(CONTRACT["quarantineReasonPrecedence"])
    columns = {c for t in DEFS.values() for c in t["columns"]}
    for query in snapshot["queries"].values():
        need(
            {"pass"} <= query.keys() <= {"pass", "rowCount", "rows", "columns", "expected"}
            and set(query.get("columns", [])) <= columns,
            "Unexpected query results",
        )
        rows = query.get("rows", [])
        need(len(rows) == query.get("rowCount", 0), "Unmatched query row count")
        for group in (rows, query.get("expected", [])):
            for row in group:
                need(len(row) == len(query.get("columns", [])), "Mismatched answer width")
                for v in row:
                    need(
                        v is None
                        or type(v) in (float, int)
                        or (
                            isinstance(v, str)
                            and (
                                v in allowed
                                or re.fullmatch(
                                    r"(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|-?[0-9]+(?:[.][0-9]+)?)", v
                                )
                            )
                        ),
                        "Nonpublic text in query answer",
                    )


def check_review(run_id, note, projection):
    reviews = evidence.review_traces
    bridge = reviews.quail_bridge
    fields(
        note, "anchor attempt command category recommendation projection_sha256 review_sha256 audit"
    )
    audit = note["audit"]
    fields(
        audit,
        "backend server_model planning_profile quail_revision splash_version protocol "
        "weights device_profile query plan requests prompt_tokens generated_tokens cached_tokens "
        "query_seconds active_lanes rejected",
    )
    need(
        audit["weights"]
        == {k: v["sha256"] for k, v in bridge.LOCK["files"].items() if k.startswith("target/")}
        and audit["splash_version"] == bridge.LOCK["version"]
        and audit["planning_profile"] == bridge.PROFILE
        and audit["device_profile"] == bridge.DEVICE
        and len(audit["rejected"]) <= 1,
        "Unexpected review engine",
    )
    for retry in audit["rejected"]:
        fields(retry, "response_sha256 requests")
        need(HASH.fullmatch(retry["response_sha256"]) and retry["requests"] == 1, "Invalid retry")
    entry = dict(note, projection=projection, status="reviewed")
    reviews.verify(
        {"schema": reviews.SCHEMA, "model": bridge.MODEL, "reviews": {run_id: entry}},
        {run_id: projection},
    )


def projected(attempt):
    n = attempt["number"]
    result = []
    prev = 0
    for i, ev in enumerate(attempt["events"]):
        need(
            set(ev)
            == {
                "line",
                "id",
                "anchor",
                "command",
                "exit",
                "mentions",
                "signals",
                "output",
                "excerpt",
            },
            "Unrecognized fields in command receipt",
        )
        need(type(ev["line"]) is int and ev["line"] > prev, "Invalid event line")
        prev = ev["line"]
        need(ev["anchor"] == f"A{n}C{i}", "Invalid command ordering")
        result.append(
            dict(
                anchor=ev["anchor"],
                attempt=n,
                command=i,
                exit=ev["exit"],
                mentions=ev["mentions"],
                signals=ev["signals"],
            )
        )
    if not result:
        result.append(
            dict(
                anchor=f"A{n}NONE",
                attempt=n,
                command=None,
                exit=None,
                mentions=[],
                signals=["no completed command"],
            )
        )
    return result


def verify_trace(record, trace, *, complete, zones):
    fields(
        record,
        "accepted attempts finished_at input_receipt_sha256 model provider run_id "
        "scheduleSha256 schema_version selected_skills slot started_at",
    )
    fields(trace, "id sourceSha256 attempts" + (" review" if complete else ""))
    need(
        trace["id"] == record["run_id"] and len(trace["attempts"]) == len(record["attempts"]),
        "Unmatched trace",
    )
    projections = []
    for a, r in zip(trace["attempts"], record["attempts"], strict=True):
        fields(a, "number events files checks hashes submitted rebuilt build auditProblems")
        fields(
            r,
            "accepted attempt budget elapsed_seconds events_file exit_code findings independent "
            "promptSha256 receiptIntact timeout usage verification_file "
            "workspace_snapshot commands",
        )
        if r["usage"]:
            fields(r["usage"], "cached_input_tokens input_tokens output_tokens")
        if a["build"] is not None:
            fields(a["build"], "models pass results tests")
            need(all(type(v) in (int, bool) for v in a["build"].values()), "Non-numeric dbt count")
        for c in a["checks"]:
            fields(c, "name pass")
            need(type(c["pass"]) is bool and type(c["name"]) is str, "Invalid check")
        for s in ("submitted", "rebuilt"):
            check_snapshot(a[s], zones)
        need(
            a["number"] == r["attempt"] and len(a["events"]) == r["commands"],
            "Invalid attempt count",
        )
        need(
            all(c["pass"] for c in a["checks"]) == r["accepted"] and bool(a["checks"]),
            "Recorded decision differs from checks",
        )
        need(
            [c["name"] for c in a["checks"] if not c["pass"]] == r["findings"],
            "Failure reason differs",
        )
        need(all(HASH.fullmatch(v) for v in a["hashes"].values()), "Non-digest source field")
        for file in a["files"]:
            p = Path(file)
            need(
                str(p) == file
                and all(evidence.SIMPLE_PATH.fullmatch(x) for x in p.parts)
                and p.parts[0] not in evidence.EXCLUDED
                and p.suffix in evidence.SUFFIXES,
                "Unexpected project file",
            )
        projections.extend(projected(a))
    evidence.review_traces.validate_rows(projections)
    if complete:
        note = trace["review"]
        check_review(record["run_id"], note, projections)
        need(
            note["projection_sha256"] == evidence.review_traces.digest(projections),
            "Quail input differs",
        )
        parsed = evidence.review_traces.parse_note(
            json.dumps({k: note[k] for k in ("category", "anchor", "recommendation")}), projections
        )
        need(all(note[k] == v for k, v in parsed.items()), "Mismatched command anchor")
    return len(projections)


def check_objects(con, base, inventory, runs, complete):
    seen = {}
    expected = {"runs.json", "index.json"}
    if complete:
        expected.update(["summary.json", "markers.json"])
    lookup = zone_lookup(STUDY / "heldout/green-2025-01")
    zones = set(lookup.values())
    counts = dict(commands=0, attempts=0, exports=0, uniqueObjects=0)
    bundle = rebuild.Bundle(base)
    for record in runs:
        bundle.trace(record["run_id"])
        name = "traces/" + record["run_id"] + ".json"
        expected.add(name)
        trace = evidence.load(base / name)
        verify_trace(record, trace, complete=complete, zones=zones)
        for a in trace["attempts"]:
            counts["attempts"] += 1
            counts["commands"] += len(a["events"])
            for rel, sha in a["hashes"].items():
                if not rel.startswith("exports/"):
                    continue
                need(rel in {"exports/" + key + ".parquet" for key in DEFS}, "Unexpected export")
                path = "objects/" + sha + ".parquet"
                expected.add(path)
                need(inventory.get(path) == sha, "Object digest mismatch")
                table = Path(rel).stem
                if sha not in seen:
                    screen_parquet(con, base / path, table, zones, lookup.keys())
                    seen[sha] = table
                need(seen[sha] == table, "One object used for unlike schemas")
                counts["exports"] += 1
    counts["uniqueObjects"] = len(seen)
    need(expected == set(inventory), "Unexpected or missing receipt")
    return counts


def check_identities(text, name):
    """Keep Python imports intact while screening their surrounding text for hosts."""
    # The agent tried both the real adapter module and an incorrect shorter import.
    # Only skip those import expressions while scanning. The archived bytes stay intact.
    for expression in (
        "from dbt.adapters.duckdb.environments.local import ",
        "from dbt.adapters.duckdb.local import ",
        "import dbt.adapters.duckdb.environments.local as ",
        "import dbt.adapters.duckdb.local as ",
        "ModuleNotFoundError: No module named 'dbt.adapters.duckdb.local'",
    ):
        text = text.replace(expression, " ")
    if MARKS.search(text):
        raise ValueError(name + ": review identity-like text")


def verify(base, *, allow_partial=False):
    need(base.is_dir() and not base.is_symlink(), "Missing evidence directory")
    entries = list(base.rglob("*"))
    need(not any(f.is_symlink() for f in entries), "Symlink in export")
    inventory = evidence.load(base / "integrity.json")
    actual = {p.relative_to(base).as_posix() for p in entries if p.is_file()}
    need(actual == set(inventory) | {"integrity.json"}, "Evidence inventory differs")
    for name, value in inventory.items():
        path = checked_file(base, name, value)
        if path.suffix == ".json":
            text = path.read_text()
            evidence.ensure_public(text, name)
            check_identities(text, name)
    index = evidence.load(base / "index.json")
    fields(index, "schema complete planned scheduleSha256")
    need(type(index["complete"]) is bool, "Invalid completion flag")
    complete = index["complete"] is True
    need(complete or allow_partial, "Incomplete cohort")
    raw = evidence.load(base / "runs.json")
    fields(raw, "schema scheduleSha256 runs")
    need(
        index["schema"] == 1
        and index["planned"] == 144
        and index["scheduleSha256"] == raw["scheduleSha256"],
        "Mismatched cohort",
    )
    analysis = analyze.analyze(raw, partial=not complete)
    if complete:
        need(analysis == evidence.load(base / "summary.json"), "Statistics do not match receipts")
        if __package__:
            from .markers import calculate
        else:
            from markers import calculate
        need(
            calculate(base, raw) == evidence.load(base / "markers.json"),
            "Exploratory counts changed",
        )
    with duckdb.connect(config={"threads": 1}) as con:
        con.execute("SET autoinstall_known_extensions=false")
        return check_objects(con, base, inventory, raw["runs"], complete)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=STUDY / "results")
    parser.add_argument("--partial", action="store_true")
    args = parser.parse_args()
    print(
        "Validated publication inventory and all export fields.",
        verify(args.root, allow_partial=args.partial),
    )


if __name__ == "__main__":
    main()
