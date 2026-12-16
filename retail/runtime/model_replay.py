"""Offline export. Do not execute agent scripts, Jinja or dbt."""

import argparse
import csv
import json
import re
from collections import Counter
from datetime import date
from hashlib import sha256
from pathlib import Path
from threading import Timer

import duckdb

ROOT = Path(__file__).resolve().parents[2]
PLAN = ROOT / "retail/plan.json"
if (
    sha256(PLAN.read_bytes()).hexdigest()
    != "17d6ef54de7b27745ebc959620e0f50fda7b7ac394722837a6f9881b7a642b4d"
):
    raise ValueError("Frozen plan changed")
HASHES = json.loads(PLAN.read_bytes())["inputHashes"]
TABLES = ("ledger", "exceptions", "cashbook", "product_leaders")
CONFIG = {
    "threads": 1,
    "memory_limit": "192MB",
    "temp_directory": "",
    "python_enable_replacements": False,
    "autoinstall_known_extensions": False,
    "autoload_known_extensions": False,
    "allow_community_extensions": False,
    "allow_unsigned_extensions": False,
    "allow_persistent_secrets": False,
}
READERS = {
    "input/lines.parquet": ("read_parquet", "parquet_scan"),
    "input/period.csv": ("read_csv", "read_csv_auto", "csv_scan", "csv_scan_auto"),
}
GENERATORS = {"range", "generate_series", "unnest"}
PRIVATE = re.compile(
    r"(?i)[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]|://|@[\w-]+\."
    r"|(?:^|[\s'\"\x60(])(?:~?/[a-z_]|[a-z]:[\\/]|\\\\)|(?:\.\.|\.local|\.git|\.codex)/"
    r"|(?:/users/|/home/|/tmp/|/private/|/var/|localhost|127\.0\.0\.1|<script|-----BEGIN)"
    r"|\b(?:api[_-]?key|password|passwd|secret|access[_-]?token|bearer|authorization|env_var|getenv)\b"
    r"|\b(?:sk-[\w-]{12,}|gh[pousr]_[\w-]+|github_pat_|AKIA[A-Z0-9]{16}|xox[baprs]-|[a-z0-9+/=_-]{52,})"
)


class Omit(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Omit(reason)


def regular(file, size=1 << 20):
    require(
        file.resolve(strict=True) == file and file.is_file(), "not a regular local file"
    )
    require(file.stat().st_size <= size, "file too large")
    return file


def text_ok(value):
    require(
        value and len(value.encode()) <= 32768 and not PRIVATE.search(value),
        "empty, too long or potentially private text",
    )
    return value


def parse(db, sql):
    tree = json.loads(
        db.execute(
            "SELECT json_serialize_sql(?, skip_empty:=true, skip_null:=true)", [sql]
        ).fetchone()[0]
    )
    require(len(tree.get("statements", [])) == 1, "expected one SELECT")
    return tree["statements"][0]["node"]


def walk(node, scope=frozenset()):
    if isinstance(node, dict):
        scope = scope.union(
            c["key"].lower() for c in node.get("cte_map", {}).get("map", [])
        )
        yield node, scope
        for child in node.values():
            yield from walk(child, scope)
    elif isinstance(node, list):
        for child in node:
            yield from walk(child, scope)


def function_end(source, start, offsets):
    depth = 0
    for pos in offsets:
        if pos < start:
            continue
        if source[pos] == 40:
            depth += 1
        if source[pos] == 41:
            depth -= 1
            if depth == 0:
                return pos + 1
    raise Omit("no reader boundary")


def reader_options(path, args):
    fixed_types = False
    no_detect = False
    for arg in args:
        left = arg.get("left", {}).get("column_names", [])
        key = (arg.get("alias") or (left[0] if len(left) == 1 else "")).lower()
        value = arg.get("right", arg)
        if key in {"header", "auto_detect"} and path == "input/period.csv":
            flag = value.get("child", {}).get("value", {}).get("value")
            if key == "auto_detect" and flag == "f":
                no_detect = True
            else:
                require(flag == "t", "reader flag")
        elif key in {"columns", "types", "dtypes"} and path == "input/period.csv":
            fields = [
                (c.get("alias"), str(c.get("value", {}).get("value")).upper())
                for c in value.get("children", [])
            ]
            require(
                fields == [("first_day", "DATE"), ("last_day", "DATE")],
                "custom reader types",
            )
            fixed_types = True
        else:
            raise Omit("unsupported reader option")
    require(not no_detect or fixed_types, "reader flag without column types")


def compile_model(db, models, target, dates, functions):
    # Replace only DuckDB's parsed relation spans, preserving the original expressions.
    ctes, done, stack = {}, {}, set()

    def visit(name, schema="main", catalog=""):
        matches = [
            m
            for m in models
            if m["alias"].lower() == name
            and (not schema or m["schema"].lower() == schema)
            and (not catalog or m["database"].lower() == catalog)
        ]
        require(len(matches) == 1, "missing or ambiguous model")
        model = matches[0]
        key = model["unique_id"]
        require(key not in stack and len(stack) < 20, "cycle or excessive depth")
        if key in done:
            return done[key]
        stack.add(key)
        sql = text_ok(model.get("compiled_code", "")).strip()
        require("__browser_" not in sql.lower(), "reserved CTE name")
        src = sql.encode()
        offsets = [i for i, _ in duckdb.tokenize(sql)]
        fixes = []
        if offsets and src[offsets[-1]] == 59:
            fixes.append((offsets[-1], offsets[-1] + 1, ""))
        for ref, scope in walk(parse(db, sql)):
            kind = ref.get("type")
            if kind not in ("BASE_TABLE", "TABLE_FUNCTION"):
                continue
            start = ref["query_location"]
            if kind == "TABLE_FUNCTION":
                fn = ref["function"]
                alias = fn["function_name"].lower()
                if alias in GENERATORS:
                    continue
                args = fn.get("children", [])
                path = args[0].get("value", {}).get("value") if args else None
                require(isinstance(path, str), "nonliteral reader")
                path = path.removeprefix("./")
                require(
                    alias in READERS.get(path, ())
                    and not fn.get("schema")
                    and not fn.get("catalog"),
                    "unsupported reader",
                )
                reader_options(path, args[1:])
                end = function_end(src, start, offsets)
            else:
                alias = ref["table_name"]
                sch, cat = (
                    ref.get("schema_name", "").lower(),
                    ref.get("catalog_name", "").lower(),
                )
                if not sch and not cat and alias.lower() in scope:
                    continue
                path = alias.removeprefix("./")
                if path in READERS:
                    quote = chr(src[start])
                    require(quote in ("'", '"'), "invalid input literal")
                    literal = (quote + alias + quote).encode()
                    require(src.startswith(literal, start), "unsupported file literal")
                    end = start + len(literal)
                    alias = Path(path).stem
                else:
                    require(re.fullmatch(r"[a-zA-Z_]\w*", alias), "invalid relation")
                    parts = [s for s in (cat, sch, alias) if s]
                    pattern = r"\s*\.\s*".join(
                        r'(?:"{0}"|{0})'.format(re.escape(s)) for s in parts
                    )
                    match = re.compile(pattern.encode(), re.IGNORECASE).match(
                        src, start
                    )
                    require(match, "unresolved relation span")
                    end = match.end()
            if path == "input/lines.parquet" or (
                path == "lines"
                and not any(m["alias"].lower() == "lines" for m in models)
            ):
                relation = "__browser_lines"
                ctes[relation] = "SELECT * FROM lines"
            elif path == "input/period.csv":
                relation = "__browser_period"
                ctes[relation] = (
                    f"SELECT DATE '{dates[0]}' AS first_day, DATE '{dates[1]}' AS last_day"
                )
            else:
                relation, _ = visit(alias.lower(), sch, cat)
            if not ref.get("alias") and re.search(
                r"(?i)\b" + re.escape(alias) + r'"?\s*\.', sql
            ):
                relation += f' AS "{alias}"'
            fixes.append((start, end, relation))
        for start, end, replacement in sorted(fixes, reverse=True):
            src = src[:start] + replacement.encode() + src[end:]
        key_name = f"__browser_{len(done) + 1}_{name}"
        ctes[key_name] = src.decode().strip()
        stack.remove(key)
        done[key] = (key_name, model)
        return done[key]

    root, model = visit(target)
    body = ctes.pop(root)
    prefix = ",\n".join(f"{key} AS (\n{value}\n)" for key, value in ctes.items())
    sql = text_ok(
        ("WITH " + prefix + "\n" if prefix else "")
        + "SELECT * FROM (\n"
        + body
        + "\n) AS submitted"
    )
    for item, _ in walk(parse(db, sql)):
        if item.get("type") == "TABLE_FUNCTION":
            require(
                item["function"]["function_name"].lower() in GENERATORS,
                "nonlocal table function",
            )
        if item.get("function_name"):
            fn = item["function_name"].lower()
            require(
                fn in functions and not item.get("schema") and not item.get("catalog"),
                "nonstandard or unstable function",
            )
    require(db.get_table_names(sql) <= {"lines"}, "query requires another table")
    return sql, model


def fetch(db, sql):
    result = db.execute(sql)
    schema = [(column[0], str(column[1])) for column in result.description]
    rows = result.fetchmany(100001)
    require(len(rows) <= 100000, "row limit")
    return schema, Counter(rows)


def extract(project, panel, output, reasons, rebuilt=None, *, source=None, hashes=None):
    if source is None and hashes is None:
        source = ROOT / "retail" / "data" / panel
        hashes = {
            k: HASHES[f"retail/data/{panel}/{k}"]
            for k in ("lines.parquet", "period.csv")
        }
    require(source is not None and hashes is not None, "missing registered input")
    require(project.resolve(strict=True) == project, "linked project")
    for name in ("lines.parquet", "period.csv"):
        content = regular(project / "input" / name, 16 << 20).read_bytes()
        require(
            sha256(content).hexdigest() == hashes[name],
            "input changed",
        )
    (bounds,) = csv.DictReader(content.decode().splitlines())
    dates = [date.fromisoformat(bounds[k]) for k in ("first_day", "last_day")]
    saved_manifest = project / "target/manifest.json"
    use_copy = not saved_manifest.exists() and rebuilt is not None
    chosen = rebuilt if use_copy else saved_manifest
    manifest = json.loads(regular(chosen, 32 << 20).read_bytes())
    models = [
        m
        for m in manifest["nodes"].values()
        if m.get("resource_type") == "model"
        and m.get("config", {}).get("materialized") != "ephemeral"
    ]
    for model in models:
        # A later dbt command can replace the manifest with a partial one.
        # Use the saved compiled file only if it belongs to this project.
        if model.get("compiled_code") or use_copy:
            continue
        path, package = model["original_file_path"], model["package_name"]
        if not (
            re.fullmatch(r"[a-zA-Z0-9_-]+", package)
            and re.fullmatch(r"(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\.sql", path)
        ):
            continue
        compiled = project / "target/compiled" / package / path
        if (
            compiled.exists()
            and regular(project / path).read_text().strip() == model["raw_code"].strip()
        ):
            model["compiled_code"] = regular(compiled).read_text()
    submitted = regular(project / "serving.duckdb", 128 << 20)
    require(not (project / "serving.duckdb.wal").exists(), "uncheckpointed database")
    with (
        duckdb.connect(config=CONFIG) as db,
        duckdb.connect(
            str(submitted),
            read_only=True,
            config={**CONFIG, "enable_external_access": False},
        ) as saved,
    ):
        # Load only the pinned raw input. The reference ledger, cashbook,
        # exceptions and rankings are not available during this comparison.
        raw = source / "lines.parquet"
        require(
            sha256(raw.read_bytes()).hexdigest() == hashes["lines.parquet"],
            "archived input changed",
        )
        db.execute("CREATE TABLE lines AS FROM read_parquet(?)", [str(raw)])
        db.execute("SET enable_external_access=false")
        for connection in (db, saved):
            connection.execute("SET lock_configuration=true")
        functions = GENERATORS | {
            name
            for (name,) in db.execute("""
            SELECT DISTINCT function_name FROM duckdb_functions()
            WHERE internal AND function_type IN ('scalar','aggregate') AND stability='CONSISTENT'
              AND NOT regexp_matches(function_name,'^(current_|getvariable|read_|pragma_|duckdb_|query)')""").fetchall()
        }
        require(
            not saved.execute(
                "SELECT COUNT(*) FROM system.main.duckdb_functions() WHERE NOT internal"
            ).fetchone()[0],
            "database defines custom functions",
        )
        physical = {
            name.lower()
            for (name,) in saved.execute("""
            SELECT table_name FROM system.main.duckdb_tables() WHERE schema_name='main' AND NOT internal""").fetchall()
        }
        for name in TABLES:
            timer = Timer(10, lambda: (db.interrupt(), saved.interrupt()))
            try:
                db.execute("BEGIN TRANSACTION READ ONLY")
                timer.start()
                require(name in physical, "output is not a physical table")
                sql, node = compile_model(db, models, name, dates, functions)
                path = text_ok(node["original_file_path"])
                require(
                    re.fullmatch(r"(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\.sql", path),
                    "unsafe model path",
                )
                original = text_ok(regular(project / path).read_text())
                require(
                    original.strip() == node["raw_code"].strip(),
                    "template and manifest differ",
                )
                actual, rows = fetch(db, sql)
                expected, target = fetch(saved, f'SELECT * FROM main."{name}"')
                require(actual == expected, "column name or type mismatch")
                require(rows == target, "row multiset mismatch")
                output[name] = {
                    "sql": sql,
                    "original": original,
                    "path": path,
                    "rows": rows.total(),
                }
            except (
                Omit,
                duckdb.Error,
                OSError,
                ValueError,
                KeyError,
                TypeError,
                IndexError,
                AttributeError,
                OverflowError,
                csv.Error,
            ) as e:
                reasons[name] = str(e) if isinstance(e, Omit) else type(e).__name__
            finally:
                timer.cancel()
                db.execute("ROLLBACK")


def classifiers(runs, db_path, trips):
    records = {}
    with duckdb.connect(str(db_path), read_only=True) as db:
        reference = db.execute(
            "SELECT * FROM stg_trip_classification ORDER BY trip_id"
        ).fetchall()
        columns = [(d[0], d[1]) for d in db.description]
        require(len(reference) == 1000, "unexpected size of Taxi reference")
        for n in range(1, 11):
            name = f"sol-{n:02}"
            root = runs / name / "project"
            require(root.resolve(strict=True) == root, "linked teacher project")
            require(
                regular(root / "input/taxi_trips.parquet").read_bytes()
                == trips.read_bytes(),
                "teacher trips changed",
            )
            require(
                db.execute(
                    "SELECT * FROM read_csv_auto(?) ORDER BY 1",
                    [str(regular(root / "input/taxi_zones.csv"))],
                ).fetchall()
                == db.execute("SELECT * FROM taxi_zones ORDER BY 1").fetchall(),
                "zone tables differ",
            )
            (file,) = (root / "models/staging").glob("*classified*.sql")
            original = text_ok(regular(file).read_text())
            require(
                re.search(r"\bcase\s+when\b", original, re.IGNORECASE),
                "missing classifier",
            )
            text = re.sub(
                r"\{\{\s*ref\(['\"](?:stg_taxi_trips|stg_trips|raw_trips)['\"]\)\s*\}\}",
                "taxi_trips",
                original,
            )
            text = re.sub(
                r"\{\{\s*ref\(['\"](?:stg_taxi_zones|stg_zones|taxi_zones)['\"]\)\s*\}\}",
                "taxi_zones",
                text,
            )
            text = text.replace(
                "read_parquet('input/taxi_trips.parquet')", "taxi_trips"
            )
            require(
                not re.search(r"read_|[\{\};/]|[A-Za-z]:|https?", text, re.IGNORECASE),
                "unexpected classifier source",
            )
            reason = "quarantine_reason" if "as quarantine_reason" in text else "reason"
            sql = (
                "-- Select the same columns for all ten classifiers.\n"
                "SELECT trip_id, pickup_at, dropoff_at,\n"
                "       pickup_location_id, dropoff_location_id,\n"
                "       trip_distance, fare_amount, tip_amount, passenger_count,\n"
                f"       {reason} AS quarantine_reason\n"
                "FROM (\n" + text.rstrip() + "\n) AS classified\n"
                "ORDER BY quarantine_reason NULLS LAST, trip_id;"
            )
            # Parse the statement and verify relations before evaluating
            # any teacher expressions in a second, locked connection.
            with duckdb.connect(config=CONFIG) as worker:
                worker.execute(
                    "CREATE TABLE taxi_trips AS FROM read_parquet(?)", [str(trips)]
                )
                worker.execute(
                    "CREATE TABLE taxi_zones AS SELECT * FROM read_csv_auto(?)",
                    [str(regular(root / "input/taxi_zones.csv"))],
                )
                worker.execute("SET enable_external_access=false")
                worker.execute("SET lock_configuration=true")
                worker.execute("BEGIN TRANSACTION READ ONLY")
                parse(worker, sql)
                require(
                    worker.get_table_names(sql) == {"taxi_trips", "taxi_zones"},
                    "unexpected teacher relations",
                )
                values = worker.execute(sql).fetchmany(1001)
                require(
                    [(d[0], d[1]) for d in worker.description] == columns,
                    "classifier types changed",
                )
            require(sorted(values) == reference, "classifier rows changed")
            for table, select in (
                ("trip_facts", "trip_id"),
                ("quarantined_trips", "trip_id,reason"),
            ):
                actual = db.execute(
                    f"SELECT {select} FROM read_parquet(?) ORDER BY 1",
                    [str(regular(root / f"exports/{table}.parquet"))],
                ).fetchall()
                expected = [
                    (r[0],) if r[-1] is None else (r[0], r[-1])
                    for r in reference
                    if (r[-1] is None) == (table == "trip_facts")
                ]
                require(
                    len(actual) in [5, 995] and actual == expected,
                    "teacher exports differ",
                )
            records[name] = {
                "original": original,
                "sql": sql,
                "path": file.relative_to(root).as_posix(),
                "rows": len(values),
                "sha256": sha256(file.read_bytes()).hexdigest(),
            }
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--expect", type=int)
    parser.add_argument(
        "--manifests",
        type=Path,
        help="Directory of sandbox-rebuilt manifests for submissions without a saved target",
    )
    parser.add_argument(
        "--teachers",
        type=Path,
        help="Also extract and verify the ten saved classifiers from a set of teacher builds",
    )
    args = parser.parse_args()
    runs = [
        p
        for p in sorted(args.runs.absolute().iterdir())
        if p.is_dir() and not p.name.startswith(".")
    ]
    require(
        runs and (args.expect is None or len(runs) == args.expect),
        "unexpected run count",
    )
    public, diagnostics = {}, {}
    for folder in runs:
        rid = text_ok(folder.name)
        require(re.fullmatch(r"[a-z0-9][a-z0-9_-]{1,63}", rid), "unsafe run identifier")
        public[rid], diagnostics[rid] = {}, {}
        try:
            (panel,) = re.findall(r"2011-(?:03|08)-b", rid)
            rebuilt = (
                args.manifests.absolute() / (rid + ".json") if args.manifests else None
            )
            extract(folder / "project", panel, public[rid], diagnostics[rid], rebuilt)
        except (
            Omit,
            duckdb.Error,
            OSError,
            ValueError,
            KeyError,
            TypeError,
            IndexError,
            AttributeError,
            OverflowError,
            csv.Error,
        ) as e:
            diagnostics[rid]["project"] = (
                str(e) if isinstance(e, Omit) else type(e).__name__
            )
    args.destination.mkdir(parents=True, exist_ok=False)
    if args.teachers:
        teachers = classifiers(
            args.teachers.absolute(),
            ROOT / "pipeline/study/pilot/product/serving.duckdb",
            ROOT / "pipeline/examples/terra/input/taxi_trips.parquet",
        )
        (args.destination / "classifiers.json").write_text(
            json.dumps(teachers, ensure_ascii=False, indent=2) + "\n"
        )
    for file, value in (
        ("submitted.json", public),
        ("private-diagnostics.json", diagnostics),
    ):
        (args.destination / file).write_text(
            json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        )
    print(
        f"{sum(map(len, public.values()))} verified queries across {len(runs)} submissions"
    )


if __name__ == "__main__":
    main()
