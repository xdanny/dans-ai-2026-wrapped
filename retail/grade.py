"""Grade the submitted files and independently rebuild a fresh database.

No student Python or export script runs during assessment. Only the dbt command
in a disposable, offline macOS sandbox may process a submitted dbt project.
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile

import duckdb
from codex_taxi_distillation_demo.splash_client import tools_home

from retail import oracle

INTEGER = {
    "TINYINT",
    "SMALLINT",
    "INTEGER",
    "BIGINT",
    "HUGEINT",
    "UTINYINT",
    "USMALLINT",
    "UINTEGER",
    "UBIGINT",
    "UHUGEINT",
}
SKIP = {
    ".git",
    ".venv",
    ".tools",
    ".codex",
    "logs",
    "__pycache__",
    "target",
    "exports",
    "input",
    "serving.duckdb",
    "serving.duckdb.wal",
    "dbt_packages",
    ".pytest_cache",
    ".cache",
}
LIMIT = 16_000_000


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_files(root, receipt):
    for name, pin in receipt.items():
        f = root / name
        if (
            not f.is_file()
            or f.is_symlink()
            or not f.resolve().is_relative_to(root.resolve())
            or digest(f) != pin
        ):
            return False
    return True


def compare(cursor, name, wanted):
    columns = [c[0] for c in cursor.description]
    if columns != oracle.TABLES[name]:
        return {"pass": False, "error": "columns"}
    for field, t, *_ in cursor.description:
        kind = str(t)
        if oracle.TYPES[field] == "BIGINT" and kind in INTEGER:
            continue
        if kind != oracle.TYPES[field]:
            return {"pass": False, "error": "types", "column": field}
    got = cursor.fetchmany(len(wanted) + 1)
    result = {
        "pass": got == wanted,
        "rowsRead": len(got),
        "sha256": oracle.row_hash(got),
    }
    if got != wanted:
        result["error"] = "rows" if len(got) != len(wanted) else "values"
        result["firstMismatch"] = next(
            (i for i, (x, y) in enumerate(zip(got, wanted)) if x != y),
            min(len(got), len(wanted)),
        )
    return result


def database(path, ref):
    if not path.is_file() or path.is_symlink() or path.stat().st_size > 100_000_000:
        return {"pass": False, "error": "missing_database"}
    if path.with_suffix(".duckdb.wal").exists():
        return {"pass": False, "error": "pending_writes"}
    details = {}
    try:
        with duckdb.connect(
            str(path),
            read_only=True,
            config={
                "enable_external_access": "false",
                "threads": 2,
                "memory_limit": "512MB",
                "autoload_known_extensions": "false",
                "autoinstall_known_extensions": "false",
            },
        ) as con:
            tables = dict(
                con.execute("""SELECT table_name,table_type FROM information_schema.tables
                WHERE table_schema='main' AND table_catalog=current_database()""").fetchall()
            )
            for name, rows in ref.items():
                if tables.get(name) != "BASE TABLE":
                    details[name] = {"pass": False, "error": "missing_table"}
                    continue
                try:
                    details[name] = compare(
                        con.execute(
                            f"SELECT * FROM main.{name} ORDER BY {oracle.ORDERS[name]} LIMIT {len(rows) + 1}"
                        ),
                        name,
                        rows,
                    )
                except duckdb.Error:
                    details[name] = {"pass": False, "error": "unreadable_table"}
            queries = []
            stmts = con.extract_statements(oracle.QUERIES)
            for sql, expected in zip(stmts, oracle.answers(ref), strict=True):
                try:
                    out = con.execute(sql).fetchmany(len(expected) + 1)
                    queries.append(
                        {
                            "pass": out == expected,
                            "rowsRead": len(out),
                            "sha256": oracle.row_hash(out),
                        }
                    )
                except duckdb.Error:
                    queries.append({"pass": False, "error": "query"})
            ok = all(d["pass"] for d in details.values()) and all(
                d["pass"] for d in queries
            )
            return {"pass": ok, "tables": details, "answers": queries}
    except duckdb.Error:
        return {"pass": False, "error": "unreadable_database"}


def export_files(root, ref):
    details = {}
    with duckdb.connect(config={"threads": 2, "memory_limit": "512MB"}) as con:
        for name, rows in ref.items():
            f = root / "exports" / f"{name}.parquet"
            if not f.is_file() or f.is_symlink() or f.stat().st_size > LIMIT:
                details[name] = {"pass": False, "error": "missing_export"}
                continue
            try:
                cur = con.execute(
                    f"SELECT * FROM read_parquet(?) ORDER BY {oracle.ORDERS[name]} LIMIT {len(rows) + 1}",
                    [str(f)],
                )
                details[name] = {**compare(cur, name, rows), "fileSha256": digest(f)}
            except duckdb.Error:
                details[name] = {"pass": False, "error": "unreadable_export"}
    return {"pass": all(v["pass"] for v in details.values()), "tables": details}


def dbt_results(root):
    try:
        file = root / "target" / "run_results.json"
        if file.stat().st_size > LIMIT or file.is_symlink():
            raise ValueError("Invalid run results")
        records = json.loads(file.read_bytes())["results"]
        models = sum(r["unique_id"].startswith("model.") for r in records)
        tests = sum(r["unique_id"].startswith("test.") for r in records)
        ok = all(r["status"] in ("pass", "success") for r in records)
        return {
            "pass": models > 0 and tests >= 2 and ok,
            "models": models,
            "tests": tests,
            "allPassed": ok,
        }
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        return {"pass": False, "error": "missing_test_results"}


def sandbox_profile(directory, binary):
    paths = {
        str(binary.parent.parent.resolve()),
        str((binary.parent / "python").resolve().parents[1]),
    }
    read = "\n".join(
        f"(allow file-read* (subpath {json.dumps(path)}))" for path in sorted(paths)
    )
    root = json.dumps(str(directory.resolve()))
    return f"""(version 1)
    (allow default)
    (deny network*)
    (deny file-write*)
    (allow file-write* (subpath {root}) (literal "/dev/null"))
    (deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))
    (allow file-read-metadata)
    {read}
    (allow file-read* (subpath {root}))
    """


def run_build(work, log):
    binary = tools_home() / "bin/dbt"
    if not binary.is_file() or not Path("/usr/bin/sandbox-exec").is_file():
        raise RuntimeError(
            "The live checker requires the dependency-only dbt toolchain and macOS sandbox-exec"
        )
    temp = work.parent / "tmp"
    temp.mkdir()
    env = {
        "PATH": f"{binary.parent}:/usr/bin:/bin",
        "HOME": str(temp),
        "TMPDIR": str(temp),
        "DBT_SEND_ANONYMOUS_USAGE_STATS": "false",
        "DBT_USE_COLORS": "false",
        "LANG": "en_US.UTF-8",
        "PYTHONDONTWRITEBYTECODE": "1",
        "DBT_LOG_LEVEL": "info",
    }
    cmd = [
        "/usr/bin/sandbox-exec",
        "-p",
        sandbox_profile(work.parent, binary),
        str(binary),
        "build",
        "--profiles-dir",
        ".",
    ]
    with log.open("wb") as stream:
        process = subprocess.Popen(
            cmd,
            cwd=work,
            env=env,
            stdout=stream,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        try:
            return process.wait(timeout=60)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
            return 124


def rebuild(project, source, ref, log):
    if not all(
        (project / name).is_file() for name in ("dbt_project.yml", "profiles.yml")
    ):
        return {"pass": False, "error": "missing_project"}
    with tempfile.TemporaryDirectory(prefix="rebuild-") as tmp:
        dst = Path(tmp) / "project"
        shutil.copytree(
            project,
            dst,
            ignore=shutil.ignore_patterns(
                *SKIP, "*.duckdb", "*.duckdb.wal", "*.log", "*.parquet"
            ),
            symlinks=True,
        )
        if any(f.is_symlink() for f in dst.rglob("*")):
            return {"pass": False, "error": "link"}
        shutil.copytree(source, dst / "input")
        hashes = {f.name: digest(f) for f in source.iterdir()}
        code = run_build(dst, log)
        if any(f.is_symlink() for f in dst.rglob("*")) or not verify_files(
            dst / "input", hashes
        ):
            return {"pass": False, "error": "changed_inputs"}
        tests = dbt_results(dst)
        data = database(dst / "serving.duckdb", ref)
        return {
            "pass": code == 0 and tests["pass"] and data["pass"],
            "exit": code,
            "build": tests,
            "database": data,
        }


def grade(project, source, receipt, logs, probe):
    if any(f.is_symlink() for f in project.rglob("*")):
        return {"pass": False, "error": "link"}
    ref = oracle.expected(*oracle.load(source))
    locked = verify_files(project, receipt)
    original = database(project / "serving.duckdb", ref)
    exports = export_files(project, ref)
    recheck = rebuild(project, source, ref, logs / "fresh.log")
    accepted = locked and original["pass"] and exports["pass"] and recheck["pass"]
    extra = (
        rebuild(
            project, probe, oracle.expected(*oracle.load(probe)), logs / "probe.log"
        )
        if accepted
        else None
    )
    return {
        "pass": accepted,
        "intact": locked,
        "submitted": original,
        "exports": exports,
        "clean": recheck,
        "portability": extra,
    }
