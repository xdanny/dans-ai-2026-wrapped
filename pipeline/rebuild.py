"""Audit saved student Parquet exports against frozen Taxi inputs, offline.

The default mode never runs student code. Use --rebuild-trusted only for a project
you have inspected and trust to execute as your own account. See REBUILD.md.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

import duckdb

if __package__:
    from . import analyze, recheck
else:
    import analyze
    import recheck


STUDY = Path(__file__).resolve().parent / "study"
SCHEDULE_SHA = "34a5e0f1159feec50f2c0f747c7a6eb40847cc5100b2c55fc09c6c02a0b855d9"
EXPORTS = {f"exports/{name}.parquet": name for name in recheck.REQUIRED_TABLES}
SUFFIXES = {".sql", ".yaml", ".yml", ".py", ".sh", ".csv"}
RESERVED = {
    "input",
    "model-inputs",
    "exports",
    "serving.duckdb",
    "target",
    "logs",
    "dbt_packages",
    "src",
    "__pycache__",
    "build",
    "dist",
}
COMPONENT = re.compile(r"[_a-zA-Z0-9][-a-zA-Z0-9_.]{0,135}")
DIGEST = re.compile(r"[a-f0-9]{64}")
OFFLINE = {"autoload_known_extensions": "false", "autoinstall_known_extensions": "false"}
SCOPE = (
    "Saved Parquet exports loaded into a new temporary DuckDB database. "
    "The historical submitted database was not reopened."
)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def receipt_hash(value):
    # The original run.json and attempt-N.result.json use domain.write_json.
    return sha((json.dumps(value, indent=2, sort_keys=True, allow_nan=False) + "\n").encode())


def unique_object(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "Duplicate JSON key")
    return result


def decode(data):
    result = json.loads(data, object_pairs_hook=unique_object)
    require(isinstance(result, dict), "Expected a JSON object")
    return result


def plain(path):
    """Reject symlinks in path components, including dangling destination links."""
    path = Path(os.path.abspath(path))
    # macOS uses these aliases for system temporary directories.
    if sys.platform == "darwin" and path.parts[1:2] in (("var",), ("tmp",)):
        prefix = Path("/", path.parts[1])
        canonical = Path("/private", path.parts[1])
        if prefix.is_symlink() and prefix.resolve() == canonical:
            path = canonical.joinpath(*path.parts[2:])
    for part in (path, *path.parents):
        require(not part.is_symlink(), f"Symlink refused: {part.name}")
    return path


def read(path, expected=None, limit=16_000_000):
    path = plain(path)
    require(path.is_file() and path.stat().st_size <= limit, f"Missing or oversized {path.name}")
    data = path.read_bytes()
    if expected is not None:
        require(sha(data) == expected, f"SHA-256 mismatch for {path.name}")
    return data


def check_project_size(name, data, dataset):
    """Only allow a larger seed if it is an exact serialization of the pinned sample."""
    if len(data) <= 250_000:
        return
    require(
        len(data) <= 500_000
        and name == "seeds/taxi_trips.csv"
        and isinstance(dataset, str)
        and re.fullmatch(r"(?:yellow|green)-2025-(?:0[1-9]|1[0-2])", dataset),
        "Oversized project file",
    )
    signature, design = analyze.registered()
    require(signature == SCHEDULE_SHA, "Unknown study")
    original = frozen_files(dataset, design)["input/taxi_trips.parquet"]
    with tempfile.TemporaryDirectory() as tmp, duckdb.connect(config={"threads": 1}) as con:
        src, dst = Path(tmp) / "source.parquet", Path(tmp) / "canonical.csv"
        src.write_bytes(original)
        con.read_parquet(str(src)).order("trip_id").write_csv(str(dst), header=True)
        require(data == dst.read_bytes(), "Seed does not match the registered dataset")


def project_files(files, dataset=None):
    """Use the publisher's character and suffix constraints. Never overwrite staged inputs."""
    require(isinstance(files, dict), "Expected retained project files")
    result, names, directories = {}, set(), set()
    for name, text in files.items():
        parts = name.split("/")
        require(
            all(COMPONENT.fullmatch(p) and not p.endswith(".") for p in parts)
            and parts[0].lower() not in RESERVED
            and Path(name).suffix in SUFFIXES,
            "Unsafe or unknown project path",
        )
        key = name.casefold()
        parents = {p.as_posix() for p in Path(key).parents}
        require(key not in names | directories and not (names & parents), "Ambiguous project path")
        names.add(key)
        directories.update(parents)
        require(isinstance(text, str) and "\x00" not in text, "Invalid project text")
        data = text.encode("utf-8")
        check_project_size(name, data, dataset)
        result[name] = data
    return result


def frozen_files(dataset, design):
    """Dataset identity comes from the registered slot, never a trace or command."""
    base = STUDY / "heldout" / dataset
    name = f"pipeline/study/heldout/{dataset}/dataset-manifest.json"
    manifest = read(base / "dataset-manifest.json", design["inputs"][name])
    identity = decode(manifest)
    require(
        identity["fixtureRevision"] == dataset and identity["schemaVersion"] == 1,
        "Wrong held-out dataset",
    )
    files = {"input/dataset-manifest.json": manifest}
    for filename in ("taxi_trips.parquet", "taxi_zones.csv"):
        files["input/" + filename] = read(base / filename, identity["files"][filename]["sha256"])
    for filename, digest in recheck.CONTRACT_HASHES.items():
        require(design["inputs"]["pipeline/contracts/" + filename] == digest, "Contract drift")
        files["model-inputs/" + filename] = read(recheck.CONTRACTS / filename, digest)
    return files


class Bundle:
    """Check scheduled identities, original receipt hashes and each selected published byte."""

    def __init__(self, root):
        self.root = plain(root)
        plain(analyze.SCHEDULE)
        self.signature, self.design = analyze.registered()
        require(self.signature == SCHEDULE_SHA, "Unexpected study schedule")
        self.slots = {slot["id"]: slot for slot in self.design["slots"]}
        self.integrity = decode(read(self.root / "integrity.json"))
        for name, digest in self.integrity.items():
            require(isinstance(digest, str) and DIGEST.fullmatch(digest), "Invalid file hash")
            require(
                name in {"index.json", "runs.json", "summary.json", "markers.json"}
                or name == f"objects/{digest}.parquet"
                or (
                    name.startswith("traces/")
                    and name.endswith(".json")
                    and name[7:-5] in self.slots
                ),
                "Unknown integrity path",
            )
        index = decode(self.payload("index.json"))
        public = decode(self.payload("runs.json"))
        require(
            all(
                doc["schema"] == 1 and doc["scheduleSha256"] == self.signature
                for doc in (index, public)
            ),
            "Study metadata mismatch",
        )
        self.complete = index["complete"]
        require(
            type(self.complete) is bool and index["planned"] == len(self.slots),
            "Invalid coverage metadata",
        )
        self.runs = {}
        for record in public["runs"]:
            rid = record["run_id"]
            require(rid in self.slots and rid not in self.runs, "Unregistered or duplicate run")
            analyze.validate_run(record, self.slots[rid], self.signature, self.design)
            self.runs[rid] = record
        require(
            self.runs and (not self.complete or self.runs.keys() == self.slots.keys()),
            "No recorded runs or incomplete release marked complete",
        )
        require(
            {key for key in self.integrity if key.startswith("traces/")}
            == {f"traces/{rid}.json" for rid in self.runs},
            "Run and trace inventories differ",
        )

    def payload(self, name):
        require(name in self.integrity, f"Missing published digest for {name}")
        return read(
            self.root / name,
            self.integrity[name],
            limit=8_000_000 if name.startswith("objects/") else 16_000_000,
        )

    def trace(self, rid):
        require(rid in self.runs, "Choose a recorded run ID from runs.json")
        run = self.runs[rid]
        detail = decode(self.payload(f"traces/{rid}.json"))
        originals = [
            {key: value for key, value in attempt.items() if key != "commands"}
            for attempt in run["attempts"]
        ]
        require(
            detail["id"] == rid
            and detail["sourceSha256"] == receipt_hash({**run, "attempts": originals})
            and len(detail["attempts"]) == len(originals),
            "Trace differs from the original run receipt",
        )
        for number, item in enumerate(detail["attempts"], 1):
            original = originals[number - 1]
            require(type(item["number"]) is int and item["number"] == number, "Wrong attempt")
            require(
                len(item["events"]) == run["attempts"][number - 1]["commands"],
                "Recorded command count differs",
            )
            require(
                [f["name"] for f in item["checks"] if not f["pass"]] == original["findings"],
                "Recorded findings differ",
            )
            hashes = item["hashes"]
            receipts = {
                f"attempt-{number}.{s}"
                for s in ("events.jsonl", "verification.json", "audit.json", "result.json")
            }
            require(
                receipts <= hashes.keys() <= receipts | set(EXPORTS) | {"serving.duckdb"}
                and all(isinstance(h, str) and DIGEST.fullmatch(h) for h in hashes.values())
                and hashes[f"attempt-{number}.result.json"] == receipt_hash(original),
                "Unknown path, invalid digest or altered attempt receipt",
            )
            project_files(item["files"], self.slots[rid]["dataset"])
        return detail["attempts"]

    def exports(self, item):
        result = {}
        for name in EXPORTS:
            digest = item["hashes"].get(name)
            if digest is not None:
                result[name] = self.payload(f"objects/{digest}.parquet")
        return result


def stage(root, files):
    """Write byte copies to a new private directory. No links or executable bits."""
    root.mkdir(mode=0o700, exist_ok=False)
    for name, data in files.items():
        require(all(COMPONENT.fullmatch(p) for p in name.split("/")), "Unsafe staging path")
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as out:
            out.write(data)


def extract(destination, files, bundle):
    dest = plain(destination)
    require(
        not dest.exists() and dest.parent.is_dir(), "Choose a new directory in an existing parent"
    )
    protected = (STUDY, bundle.root, recheck.CONTRACTS, STUDY.parent / ".demo")
    require(
        not any(dest.is_relative_to(path) for path in protected),
        "Choose a directory outside the study",
    )
    stage(dest, files)


def snapshot(root):
    # DuckDB shares global settings across connections to the same database.
    # Limit the read-only reference check to a single worker as well.
    with duckdb.connect(str(root / "serving.duckdb"), read_only=True, config=OFFLINE) as con:
        con.execute("SET threads = 1")
        return recheck.snapshot(root)


def inspect_exports(root, inputs, exports):
    require(exports.keys() <= EXPORTS.keys(), "Unexpected export name")
    # Keep absent tables absent. The snapshot reports a failure for every missing
    # export but can still audit the others and answer unaffected questions.
    stage(root, {**inputs, **exports})
    # This directory contains no submitted source, database, views or macros.
    # Only the contract's fixed names enter SQL. File paths are bound values.
    try:
        with duckdb.connect(
            str(root / "serving.duckdb"), config={**OFFLINE, "threads": "1"}
        ) as con:
            for path, table in EXPORTS.items():
                if path not in exports:
                    continue
                con.execute(
                    f'CREATE TABLE "{table}" AS SELECT * FROM read_parquet(?)', [str(root / path)]
                )
            names = {row[0] for row in con.execute("SHOW TABLES").fetchall()}
            require(names == {EXPORTS[name] for name in exports}, "Unexpected table inventory")
        return snapshot(root)
    except (duckdb.Error, ValueError) as error:
        return {"pass": False, "errors": [str(error)], "tables": {}, "queries": {}}


def compare_recorded(item, saved):
    """A missing historical answer is not evidence that the submitted database worked."""
    recorded = (item.get("submitted") or {}).get("queries", {})
    agreement = {}
    for question in recheck.QUESTIONS:
        previous = recorded.get(question, {})
        current = saved["queries"].get(question, {})
        fields = ("columns", "rowCount", "rows")
        if not all(name in previous and name in current for name in fields):
            agreement[question] = "unavailable"
        elif all(previous[name] == current[name] for name in fields):
            agreement[question] = "match"
        else:
            agreement[question] = "different"
    return agreement


def trusted_build(work, inputs, exports, sources):
    """Run explicitly trusted dbt source in a fresh copy. This is not a security sandbox."""
    report = {"pass": False, "build": None, "snapshot": None, "errors": []}
    project, fresh, audit = work / "project", work / "fresh", work / "audit"
    stage(project, {**inputs, **sources})
    # Submit no database, cached dbt target or pre-existing exports to dbt.
    (project / "exports").mkdir()
    home = work / "home"
    home.mkdir()
    env = {
        "PATH": os.pathsep.join((str(Path(sys.executable).parent), "/usr/bin", "/bin")),
        "HOME": str(home),
        "TMPDIR": str(home),
        "LANG": "en_US.UTF-8",
        "DBT_SEND_ANONYMOUS_USAGE_STATS": "false",
        "DBT_PARTIAL_PARSE": "false",
        "PIP_NO_INDEX": "1",
        "UV_OFFLINE": "1",
        "DBT_THREADS": "1",
        "OMP_NUM_THREADS": "1",
        "OPENBLAS_NUM_THREADS": "1",
    }
    try:
        require(
            "dbt_project.yml" in sources and "profiles.yml" in sources,
            "Missing dbt project or profile",
        )
        with patch.dict(os.environ, env, clear=True):
            report["build"] = recheck.rebuild_copy(project, fresh)
        for name, data in inputs.items():
            read(fresh / name, sha(data))
        database = plain(fresh / "serving.duckdb")
        require(
            database.is_file() and not (fresh / "serving.duckdb.wal").exists(),
            "The fresh build needs a closed serving.duckdb",
        )
        # Never grade dbt's own rewritten exports. Recreate the audit directory
        # from original bytes held by the parent process before dbt started.
        stage(audit, {**inputs, **exports})
        shutil.copyfile(database, audit / "serving.duckdb")
        report["snapshot"] = snapshot(audit)
        report["errors"] = report["snapshot"]["errors"]
        report["pass"] = report["snapshot"]["pass"]
    except (OSError, KeyError, TypeError, ValueError, duckdb.Error) as error:
        report["errors"].append(str(error))
    return report


def inspect_run(bundle, rid, *, attempt=1, destination=None, rebuild_trusted=False):
    items = bundle.trace(rid)
    require(type(attempt) is int and 1 <= attempt <= len(items), "Attempt was not recorded")
    item = items[attempt - 1]
    dataset = bundle.slots[rid]["dataset"]
    historical = bundle.runs[rid]["attempts"][attempt - 1]
    inputs = frozen_files(dataset, bundle.design)
    exports = bundle.exports(item)
    sources = project_files(item["files"], dataset)
    if destination is not None:
        extract(destination, {**inputs, **exports, **sources}, bundle)
    with tempfile.TemporaryDirectory(prefix="taxi-exports-") as directory:
        work = Path(directory).resolve()
        saved = inspect_exports(work / "saved", inputs, exports)
        comparison = compare_recorded(item, saved)
        rebuild = trusted_build(work, inputs, exports, sources) if rebuild_trusted else None
    return {
        "id": rid,
        "dataset": dataset,
        "attempt": attempt,
        "historical": {k: historical[k] for k in ("accepted", "independent", "receiptIntact")},
        "missingExports": sorted(EXPORTS.keys() - exports.keys()),
        "savedExports": saved,
        "recordedAnalyst": comparison,
        "rebuild": rebuild,
        "pass": saved["pass"]
        and "different" not in comparison.values()
        and (rebuild is None or rebuild["pass"]),
    }


def describe(report):
    print(report["scope"])
    coverage = "complete" if report["bundleComplete"] else "partial"
    print(f"Release · {report['recordedRuns']}/{report['plannedRuns']} runs ({coverage})")
    for item in report["checks"]:
        saved = item["savedExports"]
        grade = "accepted" if item["historical"]["accepted"] else "rejected"
        tables = sum(t["pass"] for t in saved["tables"].values())
        answers = sum(q["pass"] for q in saved["queries"].values())
        print(f"{item['id']} attempt {item['attempt']} · original verifier {grade}")
        print(f"  Saved exports · {tables}/5 tables and {answers}/3 ordered answers match inputs")
        if item["missingExports"]:
            print("  Missing exports · " + ", ".join(item["missingExports"]))
        agreement = item["recordedAnalyst"]
        print("  Recorded answers · " + ", ".join(f"{k} {v}" for k, v in agreement.items()))
        for error in saved["errors"]:
            print("  " + error)
        if item["rebuild"] is not None:
            fresh = item["rebuild"]
            print(
                "  Trusted dbt rebuild against original exports and inputs · "
                + ("PASS" if fresh["pass"] else "FAIL")
            )
            for error in fresh["errors"]:
                print("  " + error)
    print(f"Checked {len(report['checks'])} attempts · " + ("PASS" if report["pass"] else "FAIL"))


def main(argv=None):
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument(
        "run_id", nargs="?", help="Registered student run ID, such as 1-green-2025-02-standard"
    )
    cli.add_argument(
        "--root", type=Path, default=STUDY / "results", help="Published evidence directory"
    )
    cli.add_argument("--attempt", type=int, choices=(1, 2), help="Submission number (default 1)")
    cli.add_argument(
        "--all", action="store_true", help="Inspect all recorded attempts without executing dbt"
    )
    cli.add_argument(
        "--extract", type=Path, metavar="NEW_DIR", help="Copy retained files for inspection"
    )
    cli.add_argument(
        "--rebuild-trusted",
        action="store_true",
        help="Execute explicitly trusted student dbt code as this user in a temporary project",
    )
    cli.add_argument(
        "--json", action="store_true", help="Print full checks and ordered results as JSON"
    )
    args = cli.parse_args(argv)
    if args.all and (args.run_id or args.attempt or args.extract or args.rebuild_trusted):
        cli.error("--all is data-only. Choose a single run to extract files or run trusted code.")
    if not args.all and not args.run_id:
        cli.error("Choose a recorded run ID or --all")
    try:
        bundle = Bundle(args.root)
        if args.all:
            checks = [
                inspect_run(bundle, rid, attempt=number)
                for rid, run in bundle.runs.items()
                for number in range(1, len(run["attempts"]) + 1)
            ]
        else:
            checks = [
                inspect_run(
                    bundle,
                    args.run_id,
                    attempt=args.attempt or 1,
                    destination=args.extract,
                    rebuild_trusted=args.rebuild_trusted,
                )
            ]
        report = {
            "schema": 1,
            "scope": SCOPE,
            "scheduleSha256": bundle.signature,
            "bundleComplete": bundle.complete,
            "plannedRuns": len(bundle.slots),
            "recordedRuns": len(bundle.runs),
            "checks": checks,
            "pass": all(item["pass"] for item in checks),
        }
        if args.json:
            print(json.dumps(report, indent=2, allow_nan=False, ensure_ascii=False))
        else:
            describe(report)
        return 0 if report["pass"] else 1
    except (
        OSError,
        KeyError,
        TypeError,
        ValueError,
        IndexError,
        AttributeError,
        duckdb.Error,
    ) as error:
        cli.error(f"Cannot verify evidence: {error}")


if __name__ == "__main__":
    sys.exit(main())
