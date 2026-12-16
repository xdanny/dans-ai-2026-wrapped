"""Independent offline evaluation. Only dbt runs candidate code, in a disposable sandbox."""

import shutil
import tempfile
from functools import lru_cache
from pathlib import Path

import duckdb

from retail import grade
from retail.incremental import inputs, oracle
from retail.oracle import row_hash

# Parquet cannot retain DuckDB's 128-bit SUM type as an integer.
INTEGERS = grade.INTEGER - {"HUGEINT", "UHUGEINT"}


@lru_cache(maxsize=2)
def expected(panel):
    deliveries, first, last = inputs.read(panel)
    return [oracle.expected(deliveries[:n], first, last) for n in range(1, 5)]


def compare(cursor, name, wanted):
    if [c[0] for c in cursor.description] != oracle.TABLES[name]:
        return {"pass": False, "error": "columns"}
    for field, t, *_ in cursor.description:
        kind = str(t)
        if oracle.TYPES[field] == "BIGINT" and kind in INTEGERS:
            continue
        if kind != oracle.TYPES[field]:
            return {"pass": False, "error": "types", "column": field}
    rows = cursor.fetchmany(len(wanted) + 1)
    result = {"pass": rows == wanted, "rowsRead": len(rows), "sha256": row_hash(rows)}
    if not result["pass"]:
        result["error"] = "rows" if len(rows) != len(wanted) else "values"
        result["firstMismatch"] = next(
            (i for i, (a, b) in enumerate(zip(rows, wanted)) if a != b),
            min(len(rows), len(wanted)),
        )
    return result


def database(file, ref):
    if not file.is_file() or file.is_symlink() or file.stat().st_size > 100_000_000:
        return {"pass": False, "error": "missing_database"}
    if file.with_suffix(".duckdb.wal").exists():
        return {"pass": False, "error": "pending_writes"}
    details = {}
    try:
        with duckdb.connect(
            str(file),
            read_only=True,
            config={
                "enable_external_access": "false",
                "threads": 2,
                "memory_limit": "512MB",
                "autoload_known_extensions": "false",
                "autoinstall_known_extensions": "false",
            },
        ) as db:
            physical = {
                r[0]
                for r in db.execute("""
                SELECT table_name FROM information_schema.tables
                WHERE table_catalog=current_database() AND table_schema='main'
                  AND table_type='BASE TABLE'""").fetchall()
            }
            for name, wanted in ref.items():
                if name not in physical:
                    details[name] = {"pass": False, "error": "missing_table"}
                    continue
                try:
                    query = f"SELECT * FROM main.{name} ORDER BY {oracle.ORDERS[name]} LIMIT {len(wanted) + 1}"
                    details[name] = compare(db.execute(query), name, wanted)
                except duckdb.Error:
                    details[name] = {"pass": False, "error": "unreadable_table"}
            answers = []
            for stmt, wanted in zip(
                db.extract_statements(oracle.QUERIES), oracle.answers(ref), strict=True
            ):
                try:
                    rows = db.execute(stmt).fetchmany(len(wanted) + 1)
                    answers.append(
                        {
                            "pass": rows == wanted,
                            "rowsRead": len(rows),
                            "sha256": row_hash(rows),
                        }
                    )
                except duckdb.Error:
                    answers.append({"pass": False, "error": "query"})
            ok = all(row["pass"] for row in [*details.values(), *answers])
            return {"pass": ok, "tables": details, "answers": answers}
    except duckdb.Error:
        return {"pass": False, "error": "unreadable_database"}


def exports(root, ref):
    details = {}
    with duckdb.connect(
        config={
            "threads": 2,
            "memory_limit": "512MB",
            "autoload_known_extensions": "false",
            "autoinstall_known_extensions": "false",
        }
    ) as db:
        for name, wanted in ref.items():
            f = root / "exports" / (name + ".parquet")
            if not f.is_file() or f.is_symlink() or f.stat().st_size > grade.LIMIT:
                details[name] = {"pass": False, "error": "missing_export"}
                continue
            try:
                cur = db.execute(
                    f"SELECT * FROM read_parquet(?) ORDER BY {oracle.ORDERS[name]} LIMIT {len(wanted) + 1}",
                    [str(f)],
                )
                details[name] = {
                    **compare(cur, name, wanted),
                    "fileSha256": grade.digest(f),
                }
            except duckdb.Error:
                details[name] = {"pass": False, "error": "unreadable_export"}
    return {"pass": all(t["pass"] for t in details.values()), "tables": details}


def has_links(folder):
    return any(p.is_symlink() for p in folder.rglob("*"))


def install_input(panel, stage, folder):
    dest = folder / "input"
    dest.mkdir(exist_ok=True)
    source = inputs.DATA / panel
    shutil.copyfile(source / "period.csv", dest / "period.csv")
    shutil.copyfile(source / inputs.FILES[stage], dest / "changes.parquet")
    return {f.name: grade.digest(f) for f in dest.iterdir() if f.is_file()}


def replay(project, panel, logs):
    """No feedback to agents. Persist the dbt workspace as the delivery changes."""
    refs = expected(panel)
    checks = {}
    with tempfile.TemporaryDirectory(prefix="delivery-audit-") as tmp:
        parent = Path(tmp)
        work = parent / "workspace"
        shutil.copytree(
            project,
            work,
            symlinks=True,
            ignore=shutil.ignore_patterns(
                *grade.SKIP, "*.duckdb", "*.duckdb.wal", "*.log", "*.parquet"
            ),
        )
        for index, (step, ref) in enumerate(zip(inputs.STEPS, refs, strict=True)):
            if has_links(parent):
                checks[step] = {"pass": False, "error": "link"}
                break
            if (parent / "tmp").is_dir():
                shutil.rmtree(parent / "tmp")
            if index:
                # The next delivery has only two files. No old raw files survive.
                shutil.rmtree(work / "input")
                (work / "target/run_results.json").unlink(missing_ok=True)
            hashes = install_input(panel, index, work)
            code = grade.run_build(work, logs / (step + ".log"))
            if has_links(parent) or not grade.verify_files(work / "input", hashes):
                checks[step] = {"pass": False, "error": "changed_inputs"}
                break
            tests = grade.dbt_results(work)
            data = database(work / "serving.duckdb", ref)
            checks[step] = {
                "pass": code == 0 and tests["pass"] and data["pass"],
                "exit": code,
                "build": tests,
                "database": data,
            }
    return checks


def accepted(v):
    stages = v.get("stages", {})
    return (
        v.get("intact") is True
        and all(v.get(k, {}).get("pass") is True for k in ("submitted", "exports"))
        and set(stages) == set(inputs.STEPS)
        and all(
            stages[key]["pass"]
            and stages[key]["exit"] == 0
            and stages[key]["build"]["pass"]
            and stages[key]["database"]["pass"]
            for key in inputs.STEPS
        )
        and stages["update"]["database"] == stages["repeat"]["database"]
    )


def assess(project, panel, receipt, logs):
    if has_links(project):
        return {"pass": False, "error": "link"}
    ref = expected(panel)[0]
    v = {
        "intact": grade.verify_files(project, receipt),
        "submitted": database(project / "serving.duckdb", ref),
        "exports": exports(project, ref),
        "stages": replay(project, panel, logs),
    }
    v["pass"] = accepted(v)
    return v
