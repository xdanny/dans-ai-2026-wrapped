"""Exercise the reference project and grader before any measured attempt."""

import json
import shutil
import tempfile
import unittest
from pathlib import Path

import duckdb

from retail import grade
from retail.incremental import grader, inputs


def reference(panel, root):
    work = root / "dbt"
    shutil.copytree(inputs.HERE / "solution", work)
    hashes = grader.install_input(panel, 0, work)
    assert grade.run_build(work, root / "reference.log") == 0
    assert grade.dbt_results(work)["pass"]
    dest = work / "exports"
    dest.mkdir()
    with duckdb.connect(str(work / "serving.duckdb"), read_only=True) as db:
        for name in grader.expected(panel)[0]:
            db.execute(
                f"COPY main.{name} TO ? (FORMAT PARQUET)",
                [str(dest / (name + ".parquet"))],
            )
    return work, {"input/" + k: v for k, v in hashes.items()}


def check(panel):
    stats = inputs.attest(panel)
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        work, receipt = reference(panel, folder)
        value = grader.assess(work, panel, receipt, folder)
        if not value["pass"]:
            raise ValueError(f"{panel} failed reference verification: {value}")
        for key, d in value["stages"].items():
            stats["steps"][key]["tests"] = d["build"]["tests"]
        assert not grader.database(work / "serving.duckdb", grader.expected(panel)[1])[
            "pass"
        ]
        (work / "exports/ledger.parquet").unlink()
        assert not grader.exports(work, grader.expected(panel)[0])["pass"]
        with duckdb.connect(str(work / "serving.duckdb")) as db:
            db.execute(
                "UPDATE cashbook SET balance_pence=balance_pence+1 WHERE sales_pence=0 AND refunds_pence=0"
            )
        assert not grader.database(work / "serving.duckdb", grader.expected(panel)[0])[
            "pass"
        ]
    print(
        panel,
        "matched four builds and twelve analyst queries. Stale state, missing exports and corrupt balances rejected.",
        flush=True,
    )
    return stats


def unit_checks():
    tests = unittest.defaultTestLoader.loadTestsFromNames(
        ["retail.incremental.test_oracle", "retail.incremental.test_trial"]
    )
    result = unittest.TextTestRunner().run(tests)
    if not result.wasSuccessful() or result.testsRun != 11 or result.skipped:
        raise ValueError("Incomplete oracle or protocol checks")
    return {"passed": result.testsRun, "duckdb": duckdb.__version__}


if __name__ == "__main__":
    info = unit_checks()
    panels = {panel: check(panel) for panel in inputs.PANELS}
    print(json.dumps({**panels, "checks": info}, sort_keys=True, indent=2))
