"""Rebuild both reference projects and check each delivery against Python."""

import argparse
import json
import shutil
import tempfile
import unittest
from collections import Counter
from pathlib import Path

import duckdb

from retail import grade, oracle, probe
from retail.incremental import grader
from retail.incremental import oracle as events
from retail.restart import grading, inputs

HERE = Path(__file__).resolve().parent
RETAIL = HERE.parent
RECORD = HERE / "preflight.json"


def _require(ok, message):
    if not ok:
        raise ValueError(message)


def _refs(panel):
    if panel in inputs.SINGLE:
        return {"clean": oracle.expected(*oracle.load(inputs.SOURCE / panel))}
    return dict(zip(inputs.STEPS, grading.expected(panel), strict=True))


def _reference(panel, root, ref):
    """Use only the original dbt models. Write their actual rows to Parquet."""
    single = panel in inputs.SINGLE
    solution = RETAIL / ("solution" if single else "incremental/solution")
    task = "single" if single else "incremental"
    work = root / "project"
    shutil.copytree(solution, work)
    shutil.copytree(HERE / "brief" / task, work / "brief")
    grading.install_input(panel, 0, work)
    receipt = {
        str(p.relative_to(work)): grade.digest(p)
        for folder in ("brief", "input")
        for p in (work / folder).iterdir()
    }
    _require(grade.run_build(work, root / "reference.log") == 0, f"{panel} build")
    build = grade.dbt_results(work)
    _require(build["pass"], f"{panel} reference tests")
    export = work / "exports"
    export.mkdir()
    with duckdb.connect(str(work / "serving.duckdb"), read_only=True) as db:
        for name in ref:
            # A DuckDB HUGEINT sum becomes a floating-point column in Parquet.
            # Cast the single-file reference sums to an integer type it preserves.
            cols = db.table(name)
            fields = [
                f"{field}::BIGINT AS {field}" if str(kind) == "HUGEINT" else field
                for field, kind in zip(cols.columns, cols.types, strict=True)
            ]
            db.execute(
                f"COPY (SELECT {', '.join(fields)} FROM main.{name}) TO ? (FORMAT PARQUET)",
                [str(export / f"{name}.parquet")],
            )
    return work, receipt, build


def _mutations(work, receipt, refs, incremental):
    """Corrupt one part at a time after the reference passes."""
    database = grader.database if incremental else grade.database
    exports = grader.exports if incremental else grade.export_files
    ref = next(iter(refs.values()))
    file = work / "serving.duckdb"
    if incremental:
        _require(not database(file, refs["update"])["pass"], "Accepted stale state")
    ledger = work / "exports/ledger.parquet"
    ledger.unlink()
    _require(not exports(work, ref)["pass"], "Accepted missing export")
    shutil.copyfile(work / "exports/cashbook.parquet", ledger)
    _require(not exports(work, ref)["pass"], "Accepted swapped export")
    with duckdb.connect(str(file)) as db:
        db.execute("INSERT INTO ledger SELECT * FROM ledger LIMIT 1")
        db.execute(
            "UPDATE cashbook SET balance_pence = balance_pence + 1 "
            "WHERE sales_pence = 0 AND refunds_pence = 0"
        )
    bad = database(file, ref)
    _require(bad["tables"]["ledger"]["error"] == "rows", "Accepted duplicate")
    _require(bad["tables"]["cashbook"]["error"] == "values", "Accepted balance")
    _require(not bad["answers"][2 if incremental else 0]["pass"], "Accepted bad query")
    (work / "input/period.csv").write_text("changed")
    _require(not grade.verify_files(work, receipt), "Accepted edited input")


def _fingerprints(tables, calculator):
    queries = calculator.answers(tables)
    return {
        "tables": oracle.fingerprints(tables),
        "queries": [oracle.row_hash(rows) for rows in queries],
        "reasons": dict(Counter(r[1] for r in tables["exceptions"])),
    }


def _panel(panel):
    refs = _refs(panel)
    incremental = panel in inputs.INCREMENTAL
    calculator = events if incremental else oracle
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        work, receipt, build = _reference(panel, folder, next(iter(refs.values())))
        verdict = grading.assess(work, panel, receipt, folder)
        _require(verdict["pass"], f"{panel} reference failed: {verdict}")
        stages = verdict["stages"] if incremental else {"clean": verdict["clean"]}
        if not incremental:
            _require(verdict["portability"]["pass"], f"{panel} failed 18-row probe")
        for name, result in stages.items():
            _require(result["build"] == build, f"{panel} unexpected {name} tests")
        _mutations(work, receipt, refs, incremental)
    print(
        f"{panel} verified {len(refs)} rebuilds, four exports and adverse cases",
        flush=True,
    )
    return {
        "build": build,
        "steps": {n: _fingerprints(t, calculator) for n, t in refs.items()},
        "probeRows": 0 if incremental else len(probe.CASES),
    }


def _sources():
    """Bind the receipt to the exact grader, assignments, projects and inputs."""
    files = [
        "grade.py",
        "oracle.py",
        "probe.py",
        "incremental/grader.py",
        "incremental/oracle.py",
        "incremental/test_oracle.py",
        "incremental/test_trial.py",
        "restart/grading.py",
        "restart/preflight.py",
        "restart/test_grading.py",
        "restart/inputs.json",
    ]
    paths = [RETAIL / name for name in files]
    for folder in [
        RETAIL / "solution",
        RETAIL / "incremental/solution",
        HERE / "brief",
        inputs.SOURCE,
        inputs.DATA,
    ]:
        paths.extend(
            p for p in folder.rglob("*") if p.is_file() and not p.name.startswith(".")
        )
    _require(not any(p.is_symlink() for p in paths), "Linked preflight input")
    return {str(p.relative_to(RETAIL)): grade.digest(p) for p in paths}


def _exercise():
    inputs.check()
    sources = _sources()
    suite = unittest.defaultTestLoader.loadTestsFromNames(
        [
            "retail.restart.test_grading",
            "retail.incremental.test_oracle",
            "retail.incremental.test_trial.ProtocolTest.test_integer_roundtrip",
            "retail.incremental.test_trial.ProtocolTest.test_all_stages_required",
        ]
    )
    tests = unittest.TextTestRunner().run(suite)
    _require(tests.wasSuccessful() and not tests.skipped, "Grader unit checks failed")
    panels = {p: _panel(p) for p in inputs.SINGLE + inputs.INCREMENTAL}
    _require(sources == _sources(), "Sources changed while exercising the grader")
    return {
        "duckdb": duckdb.__version__,
        "tests": tests.testsRun,
        "files": sources,
        "panels": panels,
        "rejected": [
            "missing export",
            "swapped export",
            "duplicate ledger row",
            "wrong quiet-day balance and query answer",
            "changed input",
            "stale database on incremental update",
        ],
    }


def _encode(record):
    return (json.dumps(record, sort_keys=True, indent=2) + "\n").encode()


def verify():
    """Check the saved receipt and Python row hashes without launching dbt."""
    saved = RECORD.read_bytes()
    record = json.loads(saved)
    _require(saved == _encode(record), "Unexpected preflight serialization")
    _require(record["files"] == _sources(), "Preflight sources no longer match")
    _require(
        record["duckdb"] == duckdb.__version__ and record["tests"] == 13,
        "Unexpected runtime or incomplete test suite",
    )
    _require(
        set(record["panels"]) == set(inputs.SINGLE + inputs.INCREMENTAL),
        "Wrong reference samples",
    )
    for panel, info in record["panels"].items():
        single = panel in inputs.SINGLE
        calculator = oracle if single else events
        reference = {
            name: _fingerprints(t, calculator) for name, t in _refs(panel).items()
        }
        _require(info["steps"] == reference, f"{panel} row or SQL answer changed")
        _require(info["probeRows"] == (18 if single else 0), "Wrong portability check")
        _require(
            info["build"]
            == {
                "pass": True,
                "allPassed": True,
                "models": 4,
                "tests": 2 if single else 4,
            },
            f"{panel} reference checks changed",
        )
    return record


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    group = cli.add_mutually_exclusive_group()
    group.add_argument(
        "--generate", action="store_true", help="Run dbt and create the receipt"
    )
    group.add_argument(
        "--recheck",
        action="store_true",
        help="Repeat the dbt checks against the receipt",
    )
    args = cli.parse_args()
    if args.generate or args.recheck:
        actual = _encode(_exercise())
        if args.generate and not RECORD.exists():
            with RECORD.open("xb") as file:
                file.write(actual)
        _require(
            actual == RECORD.read_bytes(),
            "Reference evidence differs from the saved copy",
        )
    verify()
    print("Verified four samples, ten rebuild stages and thirty ordered query results.")
