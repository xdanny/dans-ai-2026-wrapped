"""Build the two-period DuckDB bundle with python -m retail.runtime.browser_sql DEST."""

import argparse
import json
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from retail import oracle
from retail.runtime.trial import PANELS

PERIODS = tuple(sorted(PANELS))
PLAN_SHA256 = "17d6ef54de7b27745ebc959620e0f50fda7b7ac394722837a6f9881b7a642b4d"


def verified_receipts():
    plan = (oracle.ROOT / "plan.json").read_bytes()
    if sha256(plan).hexdigest() != PLAN_SHA256:
        raise ValueError("The frozen input manifest changed")
    hashes = json.loads(plan)["inputHashes"]
    files = ["oracle.py", "brief/questions.sql", "brief/tables.json", "preflight.json"]
    for period in PERIODS:
        files.extend([f"data/{period}/period.csv", f"data/{period}/lines.parquet"])
    for name in files:
        if (
            sha256((oracle.ROOT / name).read_bytes()).hexdigest()
            != hashes["retail/" + name]
        ):
            raise ValueError(f"{name} differs from the frozen input")
    return json.loads((oracle.ROOT / "preflight.json").read_bytes())


def build(destination: Path):
    receipts = verified_receipts()
    questions = oracle.QUERIES.strip().split("\n\n")
    if len(questions) != 3:
        raise ValueError("Expected three frozen queries")
    destination.mkdir(parents=True, exist_ok=True)
    if any(destination.iterdir()):
        raise FileExistsError("Choose an empty directory for the SQL bundle")
    with TemporaryDirectory(dir=destination) as tmp:
        work = Path(tmp)
        file = work / "pilot.duckdb"
        periods = []
        # A schema per period keeps the input columns intact. Small blocks
        # reduce padding for the short daily tables and exception lists.
        with duckdb.connect(
            str(file), config={"threads": 1, "default_block_size": 65536}
        ) as db:
            # FSST samples strings randomly when choosing a compression method.
            db.execute("SET disabled_compression_methods='fsst'")
            for period in PERIODS:
                src = oracle.ROOT / "data" / period
                rows, first, last = oracle.load(src)
                ref = oracle.build_reference(src, work)
                receipt = receipts[period]
                if (
                    len(rows) != receipt["inputs"]
                    or oracle.fingerprints(ref) != receipt["tables"]
                ):
                    raise ValueError(f"{period} differs from the verified reference")
                db.execute(f'CREATE SCHEMA "{period}"')
                db.execute("SET schema = ?", [period])
                tables = {"lines": rows, **ref}
                for name, expected in tables.items():
                    db.execute(
                        f"CREATE TABLE {name} AS FROM read_parquet(?)",
                        [str(work / f"{name}.parquet")],
                    )
                    order = "line_id" if name == "lines" else oracle.ORDERS[name]
                    if (
                        db.execute(f"FROM {name} ORDER BY {order}").fetchall()
                        != expected
                    ):
                        raise ValueError(
                            f"{period} {name} differs from the original rows"
                        )
                answers = [
                    oracle.row_hash(db.execute(sql).fetchall()) for sql in questions
                ]
                if answers != receipt["queries"]:
                    raise ValueError(f"{period} failed the three frozen queries")
                periods.append(
                    {
                        "id": period,
                        "start": first.isoformat(),
                        "end": last.isoformat(),
                        "counts": {
                            name: len(values) for name, values in tables.items()
                        },
                    }
                )
        metadata = {
            "file": file.name,
            "sha256": sha256(file.read_bytes()).hexdigest(),
            "periods": periods,
            "questions": questions,
        }
        file.rename(destination / file.name)
        (destination / "pilot.json").write_text(json.dumps(metadata, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    build(parser.parse_args().destination)
